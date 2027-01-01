import { fireEvent, render, screen, within } from '@tests/vitest/utils/render';
import { Children, cloneElement, isValidElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_FIELD_LAYOUT, moveField } from '@/pages/LandingPages/lib/igsn-fields';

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

import { usePage } from '@inertiajs/react';

import DefaultGfzIgsnTemplate from '@/pages/LandingPages/default_gfz_igsn';
import { IGSN_HIDDEN_SECTIONS, IGSN_LEFT_COLUMN_SECTIONS, IGSN_RIGHT_COLUMN_SECTIONS } from '@/pages/LandingPages/lib/section-catalog';

const mockUsePage = vi.mocked(usePage);

describe('DefaultGfzIgsnTemplate', () => {
    const mockResource = {
        id: 1,
        resource_type: { id: 1, name: 'PhysicalObject' },
        titles: [
            { id: 1, title: 'Rock Sample Core XYZ', title_type: 'MainTitle' },
            { id: 2, title: 'Collected from Potsdam Site', title_type: 'Subtitle' },
        ],
        descriptions: [],
        creators: [
            {
                id: 1,
                position: 1,
                affiliations: [],
                creatorable: {
                    type: 'Person',
                    id: 1,
                    given_name: 'John',
                    family_name: 'Doe',
                },
            },
        ],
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
        ftp_url: null, // No FTP URL for IGSN
    };
    const allIgsnSectionsVisible = {
        leftColumn: [...IGSN_LEFT_COLUMN_SECTIONS, ...IGSN_HIDDEN_SECTIONS],
        rightColumn: IGSN_RIGHT_COLUMN_SECTIONS,
        hiddenSections: [],
    };

    beforeEach(() => {
        document.title = '';
    });

    it('loads the configured preview map only when its module is shown', async () => {
        const setPage = (hidden: boolean) => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: { ...mockResource, geo_locations: [{ id: 1, point_latitude: 30, point_longitude: 31 }] },
                    landingPage: mockLandingPage,
                    mapConfig: { basemap: { provider: 'openfreemap', language: 'en', styleUrl: '', darkStyleUrl: '' } },
                    isPreview: true,
                    cardTitles: { map: 'Sampling map' },
                    sectionOrder: { leftColumn: ['general'], rightColumn: hidden ? [] : ['map'], hiddenSections: hidden ? ['map'] : [] },
                },
            } as unknown as ReturnType<typeof usePage>);
        };
        setPage(true);
        const { rerender } = render(<DefaultGfzIgsnTemplate />);
        expect(screen.queryByTestId('map-container')).not.toBeInTheDocument();
        setPage(false);
        rerender(<DefaultGfzIgsnTemplate />);
        const map = await screen.findByRole('region', { name: 'Sampling map' }, { timeout: 3000 });
        expect(await within(map).findByRole('link', { name: 'OpenFreeMap' })).toBeVisible();
        expect(within(map).getByRole('alert')).toHaveTextContent('The map background is temporarily unavailable.');
    });

    it.each([false, true])('respects Sample Family visibility and custom heading in preview=%s', (isPreview) => {
        const child = { resource_id: 1, name: 'Current section', igsn: 'SECTION', sample_type: null, landing_page: null, children: [] };
        const root = { ...child, resource_id: 2, name: 'Parent core', igsn: 'CORE', children: [child] };
        const setPage = (hidden: boolean, single = false) => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: { ...mockResource, igsn_sample_family: single ? { root: child, member_count: 1 } : { root, member_count: 2 } },
                    landingPage: mockLandingPage,
                    isPreview,
                    cardTitles: { sample_family: 'Sample tree' },
                    sectionOrder: {
                        leftColumn: ['general'],
                        rightColumn: hidden ? ['version_notice'] : ['sample_family', 'version_notice'],
                        hiddenSections: hidden ? ['sample_family'] : [],
                    },
                },
            } as unknown as ReturnType<typeof usePage>);
        };

        setPage(false);
        const { rerender } = render(<DefaultGfzIgsnTemplate />);
        const tree = screen.getByRole('navigation', { name: 'Sample tree' });
        expect(within(tree).getByRole('button', { name: 'Collapse Parent core' })).toHaveAttribute('aria-expanded', 'true');
        expect(within(tree).getByText('Current section')).toBeVisible();
        setPage(true);
        rerender(<DefaultGfzIgsnTemplate />);
        expect(screen.queryByRole('heading', { name: 'Sample tree' })).not.toBeInTheDocument();
        setPage(false, true);
        rerender(<DefaultGfzIgsnTemplate />);
        expect(screen.queryByRole('heading', { name: 'Sample tree' })).not.toBeInTheDocument();
    });

    it.each([false, true])('renders moved fields exactly once, including hidden sources, with stable IDs in preview=%s', (isPreview) => {
        let layout = moveField(DEFAULT_FIELD_LAYOUT, 'purpose', 'acquisition', 2, []);
        layout = moveField(layout, 'method_entries', 'general', 0, []);
        layout = moveField(layout, 'description_groups', 'general', 1, []);
        layout = moveField(layout, 'current_repository_contact', 'general', 2, []);
        layout = moveField(layout, 'original_repository_contact', 'general', 3, []);
        layout = moveField(layout, 'country', 'general', 4, []);
        layout = moveField(layout, 'material', 'repositories', 0, []);
        mockUsePage.mockReturnValue({
            props: {
                resource: {
                    ...mockResource,
                    igsn_metadata: {
                        igsn: 'EXAMPLE1',
                        sample_purpose: 'Field study',
                        material: 'Rock',
                        methods: [
                            { scheme: 'Method', value: 'Coring' },
                            { scheme: 'Method', value: 'Coring' },
                            { scheme: 'Method', value: 'Logging' },
                        ],
                        description_groups: [
                            { entries: [{ scheme: 'rock', value: 'Pale rock' }] },
                            { entries: [{ scheme: 'texture', value: 'Smooth' }] },
                            { kind: 'lithology', entries: [{ scheme: 'Top Depth within Section [cm]', value: '0' }] },
                        ],
                        repository_contacts: [
                            { type: 'current', label: 'GFZ team', has_email: true },
                            { type: 'original', label: 'Collection team', has_email: true },
                        ],
                    },
                    geo_locations: [{ id: 7, country: 'Germany' }],
                    igsn_classifications: [{ id: 1, value: 'Granite' }],
                },
                landingPage: mockLandingPage,
                isPreview,
                sectionOrder: {
                    leftColumn: ['general', 'repositories'],
                    rightColumn: ['acquisition', 'version_notice', 'creators'],
                    hiddenSections: ['location', 'igsn_methods'],
                },
                cardTitles: { general: 'Sample facts', acquisition: 'Collection', creators: 'Sample authors' },
                igsnFieldLayout: layout,
            },
        } as unknown as ReturnType<typeof usePage>);
        render(<DefaultGfzIgsnTemplate />);
        const facts = screen.getByRole('region', { name: 'Sample facts' });
        expect(facts).toHaveAttribute('aria-labelledby', 'heading-general');
        expect(screen.getByRole('heading', { name: 'Sample authors' })).toBeInTheDocument();
        expect(screen.getAllByText('Coring')).toHaveLength(1);
        expect(within(facts).getByText('Top Depth within Section [cm]').nextElementSibling).toHaveTextContent('0');
        for (const value of ['Coring', 'Logging', 'Pale rock', 'Smooth', 'Germany']) expect(within(facts).getByText(value)).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Location' })).not.toBeInTheDocument();
        expect(screen.getAllByText('Field study')).toHaveLength(1);
        const acquisition = screen.getByRole('region', { name: 'Collection' });
        expect([...acquisition.querySelectorAll('dt')].slice(0, 3).map((node) => node.textContent)).toEqual([
            'Rock Classification',
            'Purpose',
            'Rock Type',
        ]);
        expect(within(acquisition).getByText('Granite')).toBeInTheDocument();
        expect(within(screen.getByRole('region', { name: 'Repositories' })).getByText('Rock')).toBeInTheDocument();
        expect(within(facts).getByRole('button', { name: 'Contact current repository' })).toBeInTheDocument();
        fireEvent.click(within(facts).getByRole('button', { name: 'Contact original repository' }));
        expect(screen.getByRole('dialog')).toHaveTextContent('Collection team');
    });

    it.each([false, true])('keeps moved placeholders, multiline descriptions and zero coordinates in preview=%s', (isPreview) => {
        let layout = moveField(DEFAULT_FIELD_LAYOUT, 'project', 'acquisition', 1, []);
        layout = moveField(layout, 'latitude', 'acquisition', 2, []);
        layout = moveField(layout, 'method_entries', 'acquisition', 3, []);
        mockUsePage.mockReturnValue({
            props: {
                resource: {
                    ...mockResource,
                    igsn_metadata: {
                        material: 'Rock',
                        description_groups: [{ entries: [{ scheme: null, value: 'Direction: NW\nCore catcher: 0' }] }],
                    },
                    geo_locations: [{ id: 1, point_latitude: 0, point_longitude: 0 }],
                },
                landingPage: mockLandingPage,
                isPreview,
                sectionOrder: { leftColumn: ['acquisition'], rightColumn: ['general'], hiddenSections: ['location', 'igsn_methods'] },
                igsnFieldLayout: layout,
            },
        } as unknown as ReturnType<typeof usePage>);
        render(<DefaultGfzIgsnTemplate />);
        const acquisition = screen.getByRole('region', { name: 'Acquisition' });
        expect([...acquisition.querySelectorAll('dt')].slice(0, 7).map((term) => [term.textContent, term.nextElementSibling?.textContent])).toEqual([
            ['Material', 'Rock'],
            ['Project', 'N/A'],
            ['Latitude', '0.000000'],
            ['Method entries', 'N/A'],
            ['Rock Classification', 'N/A'],
            ['Rock Type', 'N/A'],
            ['Description', 'Direction: NW\nCore catcher: 0'],
        ]);
        expect(screen.getAllByText('Project')).toHaveLength(1);
        expect(screen.queryByText('Description groups')).not.toBeInTheDocument();
        expect(screen.queryByText('Longitude')).not.toBeInTheDocument();
    });

    it.each([false, true])('hides fields and cards without values when the template turns N/A off in preview=%s', (isPreview) => {
        mockUsePage.mockReturnValue({
            props: {
                resource: { ...mockResource, igsn_metadata: { igsn: 'TEST', material: 'Rock' } },
                landingPage: mockLandingPage,
                isPreview,
                sectionOrder: allIgsnSectionsVisible,
                igsnFieldLayout: moveField(DEFAULT_FIELD_LAYOUT, 'purpose', 'igsn_drilling', 0, []),
                showMissingValues: false,
            },
        } as unknown as ReturnType<typeof usePage>);
        render(<DefaultGfzIgsnTemplate />);
        const labels = (name: string) => [...screen.getByRole('region', { name }).querySelectorAll('dt')].map((term) => term.textContent);
        expect(labels('General')).toEqual(['IGSN']);
        expect(labels('Acquisition')).toEqual(['Material']);
        for (const name of ['Repositories', 'Location', 'Methods', 'Drilling']) {
            expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument();
        }
        expect(screen.queryByText('N/A')).not.toBeInTheDocument();
    });

    it('shows Purpose in position three and omits the empty Drilling card in every community', () => {
        mockUsePage.mockReturnValue({
            props: {
                resource: {
                    ...mockResource,
                    community: { name: 'ICDP' },
                    igsn_metadata: { igsn: 'TEST', material: 'Rock', sample_purpose: 'Survey' },
                },
                landingPage: mockLandingPage,
                isPreview: false,
                sectionOrder: allIgsnSectionsVisible,
                igsnFieldLayout: moveField(DEFAULT_FIELD_LAYOUT, 'purpose', 'acquisition', 2, []),
            },
        } as unknown as ReturnType<typeof usePage>);
        render(<DefaultGfzIgsnTemplate />);
        expect([...screen.getByRole('region', { name: 'Acquisition' }).querySelectorAll('dt')].slice(0, 4).map((n) => n.textContent)).toEqual([
            'Material',
            'Rock Classification',
            'Purpose',
            'Rock Type',
        ]);
        expect(screen.queryByRole('heading', { name: 'Drilling' })).not.toBeInTheDocument();
        expect(within(screen.getByRole('region', { name: 'General' })).queryByText('Purpose')).not.toBeInTheDocument();
    });

    describe('Layout Structure', () => {
        it.each([
            { embargoDue: false, notice: 'The data is under embargo until 2027-01-01.' },
            { embargoDue: true, notice: 'The data embargo expired on 2027-01-01; data is awaiting manual release.' },
        ])('shows a hidden embargo status until manual release when embargoDue=$embargoDue', ({ embargoDue, notice }) => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: { ...mockLandingPage, status: 'draft' },
                    isPreview: true,
                    embargoDate: '2027-01-01',
                    embargoPending: true,
                    embargoDue,
                    sectionOrder: allIgsnSectionsVisible,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            const hero = screen.getByTestId('landing-page-resource-hero');

            expect(screen.getByText(notice)).toBeInTheDocument();
            expect(within(hero).getByText('Embargo')).toBeInTheDocument();
            expect(hero.querySelector('.lucide-eye-off')).toBeInTheDocument();
            expect(hero.querySelector('.lucide-eye')).not.toBeInTheDocument();
        });

        it.each([false, true])('announces a missing embargo date when embargoDue=%s', (embargoDue) => {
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

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('The data remains under embargo; the Available date needs correction.')).toHaveAttribute('role', 'status');
            expect(screen.queryByText(/^The data is under embargo until|^The data embargo expired on/)).not.toBeInTheDocument();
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

            render(<DefaultGfzIgsnTemplate />);

            expect(
                screen.queryByText(/^The data is under embargo until|^The data embargo expired on|^The data remains under embargo/),
            ).not.toBeInTheDocument();
            expect(within(screen.getByTestId('landing-page-resource-hero')).getByText('Published')).toBeInTheDocument();
        });

        it.each([undefined, null])('renders the main layout with Core diagnostics set to %s', (igsnCoreMissingFields) => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                    igsnCoreMissingFields,
                    sectionOrder: allIgsnSectionsVisible,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('Rock Sample Core XYZ')).toBeInTheDocument();
            expect(screen.getByTitle('Download as DataCite XML')).toHaveRole('link');
            expect(document.head.querySelector('meta[name="robots"]')).not.toBeInTheDocument();
        });

        it('renders a superseded notice for an IGSN landing page', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        related_identifiers: [
                            {
                                id: 41,
                                identifier: '10.60510/new-igsn-version',
                                identifier_type: 'DOI',
                                relation_type: 'IsObsoletedBy',
                                citation_label: 'Replacement sample record',
                            },
                        ],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: allIgsnSectionsVisible,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            const notice = screen.getByTestId('version-notice');
            expect(notice).toHaveAttribute('data-severity', 'warning');
            expect(within(notice).getByText('Replacement sample record')).toBeInTheDocument();
        });

        it('renders the server-provided preview title through Inertia Head', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    documentTitle: 'Preview: Rock Sample Core XYZ | GFZ Data Services',
                    landingPage: mockLandingPage,
                    isPreview: true,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(document.title).toBe('Preview: Rock Sample Core XYZ | GFZ Data Services');
            expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
            expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('data-inertia', 'landing-page-robots');
        });

        it('renders License & Rights independently of the unavailable Files module', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        licenses: [
                            {
                                id: null,
                                resource_right_id: 15,
                                name: 'Repository permission required.',
                                spdx_id: null,
                                reference: null,
                                source: 'raw',
                            },
                        ],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: allIgsnSectionsVisible,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.queryByRole('heading', { name: 'Files' })).not.toBeInTheDocument();
            expect(screen.getByRole('heading', { name: 'License & Rights' })).toBeInTheDocument();
            expect(screen.getByText('Repository permission required.')).toBeInTheDocument();
        });

        it('renders the IGSN and GFZ Data Services logo', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            const logo = screen.getByAltText('IGSN and GFZ Data Services');
            expect(logo).toBeInTheDocument();
            expect(logo).toHaveAttribute('src', '/images/gfz-igsn-header-2026.webp');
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

            render(<DefaultGfzIgsnTemplate />);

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

            render(<DefaultGfzIgsnTemplate />);

            const gfzLogo = screen.getByAltText('GFZ');
            expect(gfzLogo).toBeInTheDocument();
            expect(gfzLogo.closest('a')).toHaveAttribute('href', 'https://www.gfz.de');
            expect(gfzLogo.closest('picture')?.querySelector('source')).toHaveAttribute('srcset', '/images/gfz-logo_en.svg');

            const helmholtzLogo = screen.getByAltText('Helmholtz');
            expect(helmholtzLogo).toBeInTheDocument();
            expect(helmholtzLogo.closest('a')).toHaveAttribute('href', 'https://www.helmholtz.de');
            expect(helmholtzLogo.closest('picture')?.querySelector('source')).toHaveAttribute('srcset', '/images/helmholtz-logo-white.svg');
        });
    });

    describe('IGSN-specific Display', () => {
        it('shows an untyped collector in Authors and preserves the literal name in the fallback citation', () => {
            const name = 'Synthetic Field Team, Unit Seven';
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        creators: [
                            {
                                id: 0,
                                position: 0,
                                affiliations: [],
                                creatorable: { type: 'Literal', id: null, name },
                            },
                        ],
                    },
                    landingPage: mockLandingPage,
                    sectionOrder: allIgsnSectionsVisible,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByRole('heading', { name: 'Authors' })).toBeVisible();
            expect(within(screen.getByTestId('creators-list')).getByText(name)).toBeVisible();
            expect(screen.getByTestId('landing-page-resource-hero')).toHaveTextContent(name);
        });

        it('displays IGSN as resource type label', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            // The template should show "IGSN" not "PhysicalObject"
            expect(screen.getByText('IGSN')).toBeInTheDocument();
            expect(screen.queryByText('PhysicalObject')).not.toBeInTheDocument();
        });

        it('renders the main title', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('Rock Sample Core XYZ')).toBeInTheDocument();
        });

        it('uses the local sample name as a presentation-only fallback for a :tba title', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        titles: [{ id: 1, title: ' :TBA ', title_type: 'MainTitle' }],
                        igsn_metadata: {
                            igsn: 'GFLMU0020',
                            name: 'ODG_1B_1',
                            user_code: null,
                            sample_type: null,
                            material: null,
                            cruise_field_program: null,
                            sample_purpose: null,
                            collection_method: null,
                            collection_method_description: null,
                            parent: null,
                        },
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByRole('heading', { level: 1, name: 'ODG_1B_1' })).toBeInTheDocument();
            expect(screen.queryByRole('heading', { level: 1, name: /tba/i })).not.toBeInTheDocument();
        });

        it('renders the subtitle when present', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('Collected from Potsdam Site')).toBeInTheDocument();
        });
    });

    describe('Preview Mode', () => {
        it('shows preview banner when isPreview is true', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: true,
                    supportsIso19115: true,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('Preview Mode')).toBeInTheDocument();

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

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.queryByText('Preview Mode')).not.toBeInTheDocument();
        });
    });

    describe('Simplified Content (No Files section)', () => {
        it.each([false, true])('shows the enabled Abstract section without a language label (isPreview=%s)', (isPreview) => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        descriptions: [{ id: 1, value: 'Beschreibung der Probe', description_type: 'Abstract', language: 'de' }],
                    },
                    landingPage: mockLandingPage,
                    isPreview,
                    sectionOrder: allIgsnSectionsVisible,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            // A custom template can restore Abstract from the hidden zone.
            const article = within(screen.getByRole('region', { name: 'Abstract' })).getByRole('article');
            expect(article.textContent).toBe('Beschreibung der Probe');
            expect(article).toHaveAttribute('lang', 'de');
        });

        it('does not render Files section', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: {
                        ...mockLandingPage,
                        ftp_url: 'https://datapub.gfz-potsdam.de/download/test',
                    },
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            // Files section should not be rendered in IGSN template
            expect(screen.queryByText('Files')).not.toBeInTheDocument();
            expect(screen.queryByText('Download')).not.toBeInTheDocument();
        });

        it('renders Creators section when creators are provided', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        descriptions: [{ id: 1, value: 'Some abstract', description_type: 'Abstract' }],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('Authors')).toBeInTheDocument();
        });
    });

    describe('Edge Cases', () => {
        it('shows the main sample title when there is no subtitle', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        titles: [{ id: 1, title: 'Only Main Title', title_type: 'MainTitle' }],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('Only Main Title')).toBeInTheDocument();
        });

        it('handles missing title with fallback', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        titles: [],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('Untitled')).toBeInTheDocument();
        });

        it('shows the sample title without a landing page configuration', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: null,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            // Should still render without crashing
            expect(screen.getByText('Rock Sample Core XYZ')).toBeInTheDocument();
        });
    });

    describe('General & Acquisition Modules', () => {
        it('renders General module with IGSN-specific fields', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        doi: '10.60510/igsn-xyz123',
                        igsn_metadata: {
                            id: 1,
                            igsn: 'IGSN-XYZ123',
                            name: 'Local sample XYZ',
                            user_code: 'Project Alpha',
                            sample_type: 'Rock',
                            material: 'Granite',
                            collection_method: 'Drilling',
                            collection_method_description: null,
                            sample_purpose: 'Tectonic study',
                            cruise_field_program: 'Alpine 2023',
                            parent: null,
                        },
                        igsn_classifications: [
                            { id: 1, value: 'Igneous' },
                            { id: 2, value: 'Plutonic' },
                        ],
                        funding_references: [{ id: 1, funder_name: 'DFG', award_title: 'Project Alpha', award_number: '123' }],
                        dates: [
                            {
                                id: 1,
                                date_type: 'Available',
                                date_type_slug: 'Available',
                                date_value: '2024-01-15',
                                start_date: null,
                                end_date: null,
                                date_information: null,
                            },
                        ],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('General')).toBeInTheDocument();
            expect(screen.getByText('Project Alpha')).toBeInTheDocument();
            expect(screen.getByText('Alpine 2023')).toBeInTheDocument();
            expect(screen.getByText('Rock')).toBeInTheDocument();
            expect(screen.getByText('IGSN-XYZ123')).toBeInTheDocument();
            expect(screen.getByText('Local sample XYZ')).toBeInTheDocument();
            expect(screen.getAllByText(/https:\/\/doi\.org\/10\.60510\/igsn-xyz123/i).length).toBeGreaterThan(0);
            expect(screen.getByText('Tectonic study')).toBeInTheDocument();
            expect(screen.getAllByText('2024-01-15').length).toBeGreaterThan(0);
        });

        it('renders Acquisition module with IGSN-specific fields', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        igsn_metadata: {
                            id: 1,
                            sample_type: null,
                            material: 'Basalt',
                            material_descriptions: ['Fine-grained volcanic rock'],
                            comments: ['Field comments here'],
                            collection_method: 'Hand sampling',
                            collection_method_description: 'Surface outcrop',
                            sample_purpose: null,
                            cruise_field_program: null,
                            parent: null,
                        },
                        igsn_classifications: [
                            { id: 1, value: 'Igneous' },
                            { id: 2, value: 'Volcanic' },
                        ],
                        funding_references: [{ id: 1, funder_name: 'NSF', award_title: 'X', award_number: 'Y' }],
                        descriptions: [{ id: 1, value: 'DataCite Other description', description_type: 'Other' }],
                        contributors: [
                            {
                                id: 1,
                                position: 1,
                                affiliations: [],
                                contributorable: { type: 'Person', id: 1, given_name: 'Jane', family_name: 'Smith' },
                                contributor_types: ['Data Collector'],
                            },
                        ],
                        dates: [
                            {
                                id: 1,
                                date_type: 'Collected',
                                date_type_slug: 'Collected',
                                date_value: null,
                                start_date: '2023-06-01',
                                end_date: '2023-06-30',
                                date_information: null,
                            },
                        ],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: allIgsnSectionsVisible,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            const acquisitionHeading = screen.getByText('Acquisition');
            const acquisitionCard = acquisitionHeading.closest('[data-slot="landing-page-card"]');

            expect(acquisitionCard).not.toBeNull();

            const acquisition = within(acquisitionCard as HTMLElement);

            expect(acquisitionHeading).toBeInTheDocument();
            expect(acquisition.getByText('Basalt')).toBeInTheDocument();
            expect(acquisition.getByText('Basalt Classification')).toBeInTheDocument();
            expect(acquisition.getByText('Igneous, Volcanic')).toBeInTheDocument();
            expect(acquisition.getByText('Description')).toBeInTheDocument();
            expect(acquisition.queryByText('Basalt Description')).not.toBeInTheDocument();
            expect(acquisition.getByText('Fine-grained volcanic rock')).toBeInTheDocument();
            expect(acquisition.getByText('Hand sampling')).toBeInTheDocument();
            expect(acquisition.getByText('Collection Method Description')).toBeInTheDocument();
            expect(acquisition.getByText('Surface outcrop')).toBeInTheDocument();
            expect(acquisition.getByText('NSF')).toBeInTheDocument();
            expect(acquisition.getByText('Field comments here')).toBeInTheDocument();
            expect(acquisition.queryByText('DataCite Other description')).not.toBeInTheDocument();
            expect(acquisition.getByText('Jane Smith')).toBeInTheDocument();
            expect(acquisition.getByText('Start Date')).toBeInTheDocument();
            expect(acquisition.getByText('2023-06-01')).toBeInTheDocument();
            expect(acquisition.getByText('End Date')).toBeInTheDocument();
            expect(acquisition.getByText('2023-06-30')).toBeInTheDocument();
        });

        it('renders legacy DIF report fields in their explicitly assigned modules', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        community: { id: 7, name: 'ICDP' },
                        igsn_metadata: {
                            igsn: 'ICDP5052ECZI101',
                            name: '5052_2_B_23_Z',
                            material: 'Rock',
                            sample_type: 'Core',
                            sample_purpose: 'NN',
                            sample_requests: ['DFDP9999 A'],
                            sampled_by: ['Virginia Toy'],
                            field_names: ['Torlesse Greywacke'],
                            classification_comments: ['Reviewed classification'],
                            geological_ages: [{ id: 1, value: 'quaternary-cretaceous-carboniferous' }],
                            geological_units: [],
                            operators: ['GNS', 'Webster Drilling'],
                            methods: [
                                { scheme: 'MSCL', value: 'no' },
                                { scheme: 'Lithological Description', value: 'yes' },
                            ],
                            total_lengths: [{ numeric_value: '2400.1000', unit: 'm' }],
                            launch_platform_names: [],
                            launch_type_names: [],
                            navigation_types: [],
                            elevation_ranges: [],
                            age_ranges: [],
                            comments: [],
                            sizes: [],
                            parent: null,
                        },
                        igsn_classifications: [{ id: 1, value: 'metamorphic rocks' }],
                        funding_references: [{ id: 1, funder_name: 'International Continental Scientific Drilling Program' }],
                        dates: [
                            {
                                id: 1,
                                date_type: 'Available',
                                date_type_slug: 'Available',
                                date_value: '2017-03-01',
                                start_date: null,
                                end_date: null,
                                date_information: null,
                            },
                        ],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: allIgsnSectionsVisible,
                    igsnFieldLayout: {
                        ...DEFAULT_FIELD_LAYOUT,
                        acquisition: DEFAULT_FIELD_LAYOUT.acquisition.slice(0, 15),
                        igsn_drilling: DEFAULT_FIELD_LAYOUT.acquisition.slice(15),
                    },
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('DFDP9999 A')).toBeInTheDocument();
            expect(screen.getByText('Virginia Toy')).toBeInTheDocument();
            expect(screen.getByText('Torlesse Greywacke')).toBeInTheDocument();
            expect(screen.getByText('quaternary-cretaceous-carboniferous')).toBeInTheDocument();
            expect(screen.getByText('GNS; Webster Drilling')).toBeInTheDocument();
            expect(screen.getByRole('heading', { name: 'Methods' })).toBeInTheDocument();
            expect(screen.getByText('Lithological Description')).toBeInTheDocument();
            expect(screen.getByText('yes')).toBeInTheDocument();
            const drilling = within(screen.getByRole('heading', { name: 'Drilling' }).closest('section') as HTMLElement);
            expect(drilling.getByText('GNS; Webster Drilling')).toBeInTheDocument();
            expect(drilling.getByText('2400.1 m')).toBeInTheDocument();

            const acquisition = within(screen.getByRole('heading', { name: 'Acquisition' }).closest('section') as HTMLElement);
            expect(acquisition.queryByText('Total Length')).not.toBeInTheDocument();
            expect(acquisition.queryByText('Operator')).not.toBeInTheDocument();
        });

        it('shows ICDP drilling values in Acquisition even when Drilling is hidden', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        community: { id: 7, name: 'ICDP' },
                        igsn_metadata: {
                            igsn: 'ICDP-HIDDEN-DRILLING',
                            sample_type: 'Core',
                            total_lengths: [{ numeric_value: '987.6', unit: 'm' }],
                            parent: null,
                        },
                        igsn_classifications: [],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.queryByRole('heading', { name: 'Drilling' })).not.toBeInTheDocument();
            expect(screen.getByText('987.6 m')).toBeInTheDocument();
            const acquisition = within(screen.getByRole('heading', { name: 'Acquisition' }).closest('section') as HTMLElement);
            expect(acquisition.getByText('Total Length')).toBeInTheDocument();
        });

        it('keeps drilling metadata in Acquisition for non-ICDP IGSNs', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        community: { id: 8, name: 'Marine Samples' },
                        igsn_metadata: {
                            igsn: 'MARINE-DRILLING',
                            sample_type: 'Core',
                            collection_method: 'Piston corer',
                            collection_date_precision: 'day',
                            total_lengths: [{ numeric_value: '12.500', unit: 'm' }],
                            age_ranges: [{ start: '10', end: '20', unit: 'Ma', end_unit: 'Ma' }],
                            launch_platform_names: ['RV Sonne'],
                            launch_type_names: ['Research Vessel'],
                            navigation_types: ['GPS'],
                            parent: null,
                        },
                        igsn_classifications: [],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.queryByRole('heading', { name: 'Drilling' })).not.toBeInTheDocument();
            const acquisition = within(screen.getByRole('heading', { name: 'Acquisition' }).closest('section') as HTMLElement);
            expect(acquisition.getByText('Piston corer')).toBeInTheDocument();
            expect(acquisition.getByText('12.5 m')).toBeInTheDocument();
            expect(acquisition.getByText('10 – 20 Ma')).toBeInTheDocument();
            expect(acquisition.getByText('RV Sonne')).toBeInTheDocument();
            expect(acquisition.getByText('Research Vessel')).toBeInTheDocument();
            expect(acquisition.getByText('GPS')).toBeInTheDocument();
            expect(acquisition.queryByText('Collection Date Precision')).not.toBeInTheDocument();
        });

        it('hides General and Acquisition modules when no IGSN data is provided', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.queryByText('General')).not.toBeInTheDocument();
            expect(screen.queryByText('Acquisition')).not.toBeInTheDocument();
        });

        it('renders Parent IGSN as link when parent landing page is published', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        doi: '10.60510/igsn-child',
                        igsn_metadata: {
                            id: 1,
                            igsn: 'IGSN-CHILD',
                            sample_type: null,
                            material: null,
                            collection_method: null,
                            collection_method_description: null,
                            sample_purpose: null,
                            cruise_field_program: null,
                            parent: {
                                igsn: 'IGSN-PARENT',
                                doi: '10.60510/igsn-parent',
                                landing_page: {
                                    public_url: 'https://example.test/landing/parent-slug',
                                },
                            },
                        },
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            const parentLink = screen.getByRole('link', { name: 'IGSN-PARENT' });
            expect(parentLink).toBeInTheDocument();
            expect(parentLink).toHaveAttribute('href', 'https://example.test/landing/parent-slug');
        });
    });

    describe('Template customisation props', () => {
        it('uses customLogoUrl when provided', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                    customLogoUrl: 'https://cdn.example/custom.png',
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            const logo = screen.getByAltText('GFZ Data Services');

            expect(logo).toHaveAttribute('src', 'https://cdn.example/custom.png');
            expect(logo).toHaveClass('h-full', 'w-full', 'object-contain');
            expect(logo).not.toHaveClass('h-24');
            expect(logo).not.toHaveClass('dark:grayscale');
            expect(logo).not.toHaveClass('dark:invert');
            expect(logo).not.toHaveClass('dark:mix-blend-screen');
        });

        it('respects sectionOrder.leftColumn override', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        doi: '10.58050/IGSN-X',
                        igsn_metadata: {
                            id: 1,
                            sample_type: 'Rock',
                            material: 'Granite',
                            collection_method: null,
                            collection_method_description: null,
                            sample_purpose: null,
                            cruise_field_program: null,
                            parent: null,
                        },
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: {
                        leftColumn: ['files', 'acquisition', 'general', 'contact', 'model_description', 'related_work'],
                        rightColumn: [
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
                            'location',
                        ],
                    },
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            const general = screen.getByText('General');
            const acquisition = screen.getByText('Acquisition');

            // Acquisition should appear before General in the DOM with the override
            expect(acquisition.compareDocumentPosition(general) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        });

        it('does not duplicate server-rendered schema.org JSON-LD when a legacy prop is provided', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                    schemaOrgJsonLd: { '@context': 'https://schema.org', '@type': 'Dataset', name: 'Test' },
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            const script = document.querySelector('script[type="application/ld+json"]');
            expect(script).not.toBeInTheDocument();
        });

        it('falls back to "published" status when landingPage has no status and not in preview', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: mockResource,
                    landingPage: { id: 1, ftp_url: null },
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            // Should still render the page with main title; status defaulted internally
            expect(screen.getByText('Rock Sample Core XYZ')).toBeInTheDocument();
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
                        leftColumn: ['general', 'acquisition', 'contact', 'model_description', 'related_work'],
                        rightColumn: ['location'],
                    },
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('Rock Sample Core XYZ')).toBeInTheDocument();
            expect(screen.queryByText('Abstract')).not.toBeInTheDocument();
        });

        it('renders methods before abstract when the right column order requests it', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...mockResource,
                        descriptions: [
                            { id: 1, value: 'IGSN abstract', description_type: 'Abstract' },
                            { id: 2, value: 'IGSN methods', description_type: 'Methods' },
                        ],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: {
                        leftColumn: ['general', 'acquisition', 'contact', 'model_description', 'related_work'],
                        rightColumn: [
                            'methods',
                            'abstract',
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

            render(<DefaultGfzIgsnTemplate />);

            const methodsHeading = screen.getByText('Methods');
            const abstractHeading = screen.getByText('Abstract');
            expect(methodsHeading.compareDocumentPosition(abstractHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(screen.getByText('IGSN methods')).toBeInTheDocument();
        });
    });

    describe('citation section order', () => {
        const fullyVisibleResource = {
            ...mockResource,
            doi: '10.60510/igsn-order',
            igsn_metadata: {
                id: 1,
                igsn: 'IGSN-ORDER',
                sample_type: 'Rock',
                material: 'Granite',
                collection_method: 'Drilling',
                collection_method_description: null,
                sample_purpose: null,
                cruise_field_program: null,
                parent: null,
            },
            igsn_classifications: [],
            dates: [
                {
                    id: 1,
                    date_type: 'Created',
                    date_type_slug: 'Created',
                    date_value: '2026-02-01',
                    start_date: null,
                    end_date: null,
                    date_information: null,
                },
            ],
        };

        const renderWithLeftOrder = (leftColumn?: string[]) => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: fullyVisibleResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: leftColumn ? { leftColumn, rightColumn: [] } : null,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);
        };

        it('renders the new default visible modules in their configured columns', () => {
            renderWithLeftOrder();

            const general = screen.getByRole('heading', { name: 'General' });
            const citation = screen.getByRole('heading', { name: 'Cite This Resource' });
            const dates = screen.getByRole('heading', { name: 'Dates' });
            const leftColumn = within(screen.getByTestId('landing-page-left-column'));
            const rightColumn = within(screen.getByTestId('landing-page-right-column'));

            expect(leftColumn.getByRole('heading', { name: 'General' })).toBeInTheDocument();
            expect(leftColumn.getByRole('heading', { name: 'Dates' })).toBeInTheDocument();
            expect(leftColumn.getByRole('heading', { name: 'Cite This Resource' })).toBeInTheDocument();
            expect(rightColumn.getByRole('heading', { name: 'Acquisition' })).toBeInTheDocument();
            expect(leftColumn.queryByRole('heading', { name: 'Acquisition' })).not.toBeInTheDocument();
            expect(general.compareDocumentPosition(dates) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(dates.compareDocumentPosition(citation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        });

        it('keeps an excluded Available date in General while hiding it from Dates', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...fullyVisibleResource,
                        dates: [
                            {
                                id: 2,
                                date_type: 'Available',
                                date_type_slug: 'Available',
                                date_value: '2026-03-04',
                                start_date: null,
                                end_date: null,
                                date_information: null,
                            },
                        ],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    typeVisibility: {
                        excludedDateTypes: ['Available'],
                        excludedRelationTypes: [],
                    },
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByText('Release Date')).toBeInTheDocument();
            expect(screen.getByText('2026-03-04')).toBeInTheDocument();
            expect(screen.queryByRole('heading', { name: 'Dates' })).not.toBeInTheDocument();
        });

        it('keeps omitted custom modules hidden instead of silently restoring them', () => {
            renderWithLeftOrder(['dates', 'acquisition', 'general', 'contact', 'model_description', 'related_work']);

            const dates = screen.getByRole('heading', { name: 'Dates' });
            const acquisition = screen.getByRole('heading', { name: 'Acquisition' });
            const general = screen.getByRole('heading', { name: 'General' });
            const citation = screen.queryByRole('heading', { name: 'Cite This Resource' });

            expect(dates.compareDocumentPosition(acquisition) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(acquisition.compareDocumentPosition(general) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(citation).not.toBeInTheDocument();
        });

        it('preserves a configured custom citation position for IGSN', () => {
            renderWithLeftOrder(['general', 'citation', 'acquisition', 'dates', 'contact', 'model_description', 'related_work']);

            const general = screen.getByRole('heading', { name: 'General' });
            const citation = screen.getByRole('heading', { name: 'Cite This Resource' });
            const acquisition = screen.getByRole('heading', { name: 'Acquisition' });

            expect(general.compareDocumentPosition(citation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(citation.compareDocumentPosition(acquisition) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(screen.queryByRole('heading', { name: 'Files' })).not.toBeInTheDocument();
        });

        it('passes server-rendered official citations into the IGSN module', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: fullyVisibleResource,
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: allIgsnSectionsVisible,
                    citationStyles: [
                        {
                            id: 'apa-7',
                            label: 'APA 7',
                            available: true,
                            html: '<div class="csl-entry"><em>IGSN APA citation</em></div>',
                            text: 'IGSN APA citation',
                        },
                    ],
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getByTestId('citation-content')).toHaveAttribute('data-citation-style', 'apa-7');
            expect(screen.getByText('IGSN APA citation').tagName).toBe('EM');
        });

        it('renders the sample image in either configured column', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...fullyVisibleResource,
                        igsn_metadata: {
                            ...fullyVisibleResource.igsn_metadata,
                            sample_image: { url: '/storage/igsn-sample-images/gfso273n39/image.jpg', hosting: 'managed' },
                        },
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: { leftColumn: ['sample_image'], rightColumn: [] },
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(within(screen.getByTestId('landing-page-left-column')).getByRole('heading', { name: 'Sample Image' })).toBeInTheDocument();
            expect(within(screen.getByTestId('landing-page-right-column')).queryByRole('heading', { name: 'Sample Image' })).not.toBeInTheDocument();
        });

        it('renders independently movable metadata modules as separate cards', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...fullyVisibleResource,
                        descriptions: [{ id: 1, value: 'Independent abstract', description_type: 'Abstract' }],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                    sectionOrder: allIgsnSectionsVisible,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            const abstractCard = screen.getByText('Independent abstract').closest('[data-slot="landing-page-card"]');
            const creatorsCard = screen.getByRole('heading', { name: 'Authors' }).closest('[data-slot="landing-page-card"]');
            expect(abstractCard).not.toBeNull();
            expect(creatorsCard).not.toBeNull();
            expect(abstractCard).not.toBe(creatorsCard);
        });

        it('does not render cards for independently placed metadata modules without content', () => {
            mockUsePage.mockReturnValue({
                props: {
                    resource: {
                        ...fullyVisibleResource,
                        creators: [],
                        contributors: [],
                        descriptions: [],
                        funding_references: [],
                        subjects: [],
                    },
                    landingPage: mockLandingPage,
                    isPreview: false,
                },
            } as unknown as ReturnType<typeof usePage>);

            render(<DefaultGfzIgsnTemplate />);

            expect(screen.getAllByTestId('metadata-section')).toHaveLength(1);
            expect(screen.getByRole('heading', { name: 'Download Metadata' })).toBeInTheDocument();
        });
    });
});

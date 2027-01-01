import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { render, screen, waitFor } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import Docs from '@/pages/docs';
import type { UserRole } from '@/types';
import type { DataCiteDocsSettings, EditorSettings } from '@/types/docs';

const pageProps = vi.hoisted(() => ({ pathPrefix: '', publicCommunitiesEnabled: true }));

vi.mock('@inertiajs/react', () => ({
    Head: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    usePage: () => ({ props: pageProps }),
}));

beforeEach(() => {
    pageProps.pathPrefix = '';
});

vi.mock('@/layouts/app-layout', () => ({
    default: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

// Mock IntersectionObserver for scroll spy
global.IntersectionObserver = class IntersectionObserver {
    observe() {}
    disconnect() {}
    unobserve() {}
    takeRecords() {
        return [];
    }
    root = null;
    rootMargin = '';
    thresholds = [];
    // oxlint-disable-next-line typescript/no-explicit-any
} as any;

Object.defineProperty(window, 'scrollTo', {
    configurable: true,
    writable: true,
    value: vi.fn(),
});

// Default editor settings for tests
const defaultEditorSettings: EditorSettings = {
    thesauri: {
        scienceKeywords: true,
        platforms: true,
        instruments: true,
        chronostratigraphy: true,
        gemet: true,
        analyticalMethods: true,
        euroSciVoc: true,
        simpleLithology: true,
    },
    features: {
        hasActiveGcmd: true,
        hasActiveMsl: true,
        hasActiveChronostrat: true,
        hasActiveGemet: true,
        hasActiveAnalyticalMethods: true,
        hasActiveEuroSciVoc: true,
        hasActiveSimpleLithology: true,
        hasActiveLicenses: true,
        hasActiveResourceTypes: true,
        hasActiveTitleTypes: true,
        hasActiveLanguages: true,
    },
};

const defaultDataCite: DataCiteDocsSettings = {
    currentMode: 'test',
    isTestModeForcedForUser: false,
    testPrefixes: ['10.83279', '10.83186', '10.83114'],
    productionPrefixes: ['10.5880', '10.1594', '10.14470'],
    testEndpoint: 'https://api.test.datacite.org',
    productionEndpoint: 'https://api.datacite.org',
};
type EditorSettingsOverrides = {
    thesauri?: Partial<EditorSettings['thesauri']>;
    features?: Partial<EditorSettings['features']>;
};

const createEditorSettings = (overrides: EditorSettingsOverrides = {}): EditorSettings => ({
    thesauri: {
        ...defaultEditorSettings.thesauri,
        ...overrides.thesauri,
    },
    features: {
        ...defaultEditorSettings.features,
        ...overrides.features,
    },
});

const renderDocsPage = (
    userRole: UserRole,
    editorSettings: EditorSettings = defaultEditorSettings,
    dataCite: DataCiteDocsSettings = defaultDataCite,
) => {
    const user = userEvent.setup();

    render(<Docs userRole={userRole} editorSettings={editorSettings} dataCite={dataCite} />);

    return { user };
};

const openDatasetsTab = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('tab', { name: /Datasets/i }));

    expect(screen.getByText('Uploading DataCite Files')).toBeInTheDocument();
};

describe('Homepage news documentation', () => {
    it.each(['admin', 'group_leader', 'curator', 'beginner'] as const)('shows management instructions for the appropriate role: %s', (role) => {
        renderDocsPage(role);
        const heading = screen.queryByRole('heading', { name: 'Homepage News' });
        if (role === 'admin' || role === 'group_leader') {
            expect(heading).toBeInTheDocument();
            expect(screen.getByText(/Overlapping schedules are rejected/)).toBeInTheDocument();
        } else {
            expect(heading).not.toBeInTheDocument();
        }
    });
});

const openPhysicalSamplesTab = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('tab', { name: /Physical Samples/i }));

    expect(screen.getByText('What is IGSN?')).toBeInTheDocument();
};

describe('Docs page', () => {
    beforeEach(() => window.history.replaceState(null, '', '/'));
    it.each(['', '/ernie'])('keeps the IGSN guide within deployment prefix "%s"', async (prefix) => {
        pageProps.pathPrefix = prefix;
        const { user } = renderDocsPage('curator');
        await openDatasetsTab(user);
        expect(screen.getByRole('link', { name: 'IGSN Core guide' })).toHaveAttribute('href', `${prefix}/schemas/igsn/2.0/docs`);
    });

    it.each<UserRole>(['beginner', 'curator', 'group_leader', 'admin'])(
        'restricts COUNTER guidance to the matching %s capabilities',
        async (role) => {
            const { user } = renderDocsPage(role);
            const statistics = screen.queryByRole('heading', { name: 'Public Engagement Statistics' });
            const operations = screen.queryByRole('heading', { name: 'Activate and Monitor COUNTER Collection' });

            if (role === 'admin' || role === 'group_leader') {
                expect(statistics).toBeInTheDocument();
            } else {
                expect(statistics).not.toBeInTheDocument();
            }
            if (role === 'admin') {
                expect(operations).toBeInTheDocument();
            } else {
                expect(operations).not.toBeInTheDocument();
            }
            await openDatasetsTab(user);
            expect(screen.getByRole('heading', { name: 'Reading Public Usage Statistics' })).toBeInTheDocument();
        },
    );
    it('renders documentation for beginner role', () => {
        render(<Docs userRole="beginner" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        // Check for sections visible in Getting Started tab (default)
        expect(screen.getAllByText('Welcome').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Giving Feedback').length).toBeGreaterThan(0);
        expect(screen.getAllByText('API Documentation').length).toBeGreaterThan(0);
    });

    it('documents how beginners can move a contributor to Authors', async () => {
        const { user } = renderDocsPage('beginner');
        await openDatasetsTab(user);

        const heading = screen.getByRole('heading', { name: 'Moving Contributors to Authors' });
        const instructions = heading.parentElement?.textContent;

        expect(instructions).toMatch(/roles that will be discarded/i);
        expect(instructions).toMatch(/choose Yes to move the entry/i);
        expect(instructions).toMatch(/choose No.*to cancel/i);
        expect(instructions).toMatch(/contact checkbox selected.*keeps the email address and website/i);
        expect(instructions).toMatch(/separate card.*even if the person or institution is already listed/i);
    });

    it('documents the complete feedback workflow for beginner users', () => {
        render(<Docs userRole="beginner" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        const heading = screen.getByRole('heading', { name: 'Share Feedback from Any Internal Page' });
        const sectionContent = heading.parentElement;

        expect(sectionContent?.textContent).toMatch(/Give feedback near the bottom/i);
        expect(sectionContent?.textContent).toMatch(/Expand Technical details to review the context/i);
        expect(sectionContent?.textContent).toMatch(/up to the last 10 navigation or error events/i);
        expect(sectionContent?.textContent).toMatch(/Attach screenshots or paste an image into the feedback field/i);
        expect(sectionContent?.textContent).toMatch(/three PNG or JPEG images with a combined size of 5 MB/i);
        expect(sectionContent?.textContent).toMatch(/the details show its database ID/i);
    });

    it('documents changelog GitHub references for beginner users', () => {
        render(<Docs userRole="beginner" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        const heading = screen.getByRole('heading', { name: 'Review Release Changes and Their GitHub Context' });
        const sectionContent = heading.parentElement;

        expect(sectionContent?.textContent).toMatch(/after signing in, open Changelog/i);
        expect(sectionContent?.textContent).toMatch(/Related row lists every associated issue and pull request/i);
        expect(sectionContent?.textContent).toMatch(/Issue # link to review the original requirement or problem report/i);
        expect(sectionContent?.textContent).toMatch(/PR # link to review the implementation and code discussion/i);
        expect(sectionContent?.textContent).toMatch(/open in a new browser tab/i);
    });

    it('hides user management section for beginners', () => {
        render(<Docs userRole="beginner" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        // User Management should not be visible for beginners
        expect(screen.queryByText('Managing Users')).not.toBeInTheDocument();
    });

    it.each(['beginner', 'curator', 'group_leader', 'admin'] as const)(
        'shows instrument recovery help to %s with registry administration restricted by role',
        async (userRole) => {
            const { user } = renderDocsPage(userRole);
            const refreshHeading = screen.queryByRole('heading', { name: 'Refresh the Instrument Registry' });
            if (userRole === 'group_leader' || userRole === 'admin') {
                expect(refreshHeading).toBeInTheDocument();
            } else {
                expect(refreshHeading).not.toBeInTheDocument();
            }
            await openDatasetsTab(user);
            expect(screen.getByRole('heading', { name: 'Instrument Names and Diagnostics' })).toBeInTheDocument();
            expect(screen.getByRole('heading', { name: 'Retry and Save Resolved Names' })).toBeInTheDocument();
        },
    );

    it('shows user management for group_leader', () => {
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        expect(screen.getAllByText('User Management').length).toBeGreaterThan(0);
    });

    it('hides system administration for group_leader', () => {
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        // System Administration requires admin role
        expect(screen.queryByText('php artisan add-user')).not.toBeInTheDocument();
    });

    it('shows all sections for admin', () => {
        render(<Docs userRole="admin" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        expect(screen.getAllByText('Welcome').length).toBeGreaterThan(0);
        expect(screen.getAllByText('User Management').length).toBeGreaterThan(0);
        expect(screen.getAllByText('System Administration').length).toBeGreaterThan(0);
        expect(screen.getAllByText('API Documentation').length).toBeGreaterThan(0);
    });

    it('documents public traffic maintenance planning only for administrators', () => {
        const { unmount } = render(<Docs userRole="admin" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        const heading = screen.getByRole('heading', { name: 'Plan maintenance with public traffic' });
        const sectionContent = heading.parentElement;

        expect(sectionContent?.textContent).toMatch(/Last 4 weeks.*Last 12 weeks.*Last 52 weeks/s);
        expect(sectionContent?.textContent).toMatch(/Collecting.*168 weekly cells.*quietest and busiest recommendations remain hidden/s);
        expect(sectionContent?.textContent).toMatch(/Unavailable or incomplete hours are excluded.*low-sample warning/s);
        expect(sectionContent?.textContent).toMatch(/derived HMAC identifier exists only in short-lived shared-cache key names/s);

        unmount();
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.queryByRole('heading', { name: 'Plan maintenance with public traffic' })).not.toBeInTheDocument();
    });

    it('documents the legacy IGSN Handle audit command only for admins', () => {
        const { unmount } = render(<Docs userRole="admin" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.getByText('php artisan igsn:audit-legacy-handles')).toBeInTheDocument();
        expect(screen.getByText(/--batch=20 --output=\/path\/to\/report\.json/)).toBeInTheDocument();
        expect(
            screen.getByText(/missing Handles, transient or unknown responses, and report write errors produce a failure exit code/i),
        ).toBeInTheDocument();

        unmount();
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.queryByText('php artisan igsn:audit-legacy-handles')).not.toBeInTheDocument();
    });

    it('documents the RAiD update for all registration agencies', () => {
        render(<Docs userRole="admin" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        const heading = screen.getByRole('heading', { name: 'Update RAiD Projects (CLI)' });
        const sectionText = heading.parentElement?.textContent ?? '';

        expect(screen.getByText('php artisan get-raid-projects')).toBeInTheDocument();
        expect(sectionText).toMatch(/RAiD project records of all registration agencies registered at DataCite and stores each RAiD\s+once/);
        expect(sectionText).toMatch(/download link is only stored for RAiDs of the Australian Research Data Commons/);
        expect(sectionText).toContain('RAID_DATACITE_QUERY');
    });

    it('shows the complete DataCite landing-page URL migration workflow only to admins', async () => {
        const { user } = renderDocsPage('admin');
        await openDatasetsTab(user);

        expect(screen.getAllByText('DataCite Landing-Page URL Migration').length).toBeGreaterThan(0);
        expect(screen.getByRole('heading', { name: 'Preview the migration' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Start after confirmation' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Monitor progress' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Request cancellation' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Resume a paused or cancelled run' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Retry failed items' })).toBeInTheDocument();
    });

    it('hides the DataCite landing-page URL migration workflow from non-admins', async () => {
        const groupLeader = renderDocsPage('group_leader');
        await openDatasetsTab(groupLeader.user);
        expect(screen.queryByText('Preview the migration')).not.toBeInTheDocument();
    });

    it('shows assistance documentation for group leaders', () => {
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        expect(screen.getByText('Metadata Enrichment Assistance')).toBeInTheDocument();
    });

    it.each(['group_leader', 'admin'] as const)('documents subject hierarchy review for %s', (userRole) => {
        render(<Docs userRole={userRole} editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        expect(screen.getByRole('heading', { name: 'Subject Hierarchy Correction' })).toBeInTheDocument();
        expect(screen.getByText('Choose narrower terms')).toBeInTheDocument();
        expect(screen.getByText('Review the preview and confirm')).toBeInTheDocument();
        expect(screen.getByText('Keep broader tagging with a reason')).toBeInTheDocument();
        expect(screen.getByText(/selects the entire subtree even while search hides some terms/)).toBeInTheDocument();
        expect(screen.getByText(/Selecting every offered terminal term retains the broader term/)).toBeInTheDocument();
        expect(screen.getByText(/this reason is recorded only for hierarchy suggestions/)).toBeInTheDocument();
    });

    it.each(['beginner', 'curator'] as const)('hides subject hierarchy review documentation for %s', (userRole) => {
        render(<Docs userRole={userRole} editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        expect(screen.queryByRole('heading', { name: 'Subject Hierarchy Correction' })).not.toBeInTheDocument();
        expect(screen.queryByText('Keep broader tagging with a reason')).not.toBeInTheDocument();
    });

    it('documents DOI, Community, and indirect Assistance filtering for group leaders', () => {
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.getByText('Filter Pending Suggestions')).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('The Community dropdown lists only communities that have resources affected');
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes("Such results remain grouped under the suggestion's origin resource and are marked Indirect match");
            }),
        ).toBeInTheDocument();
    });

    it('documents description segmentation suggestions for group leaders', () => {
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.getByText('Description Segmentation Suggestions')).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('Description Segmentation suggestions show the current Abstract beside the proposed remaining Abstract') &&
                    text.includes('stale suggestions are rejected if the source Abstract changed after discovery.')
                );
            }),
        ).toBeInTheDocument();
    });

    it('documents description language suggestion review for group leaders', () => {
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.getByText('Suggested Description Languages')).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('Description language suggestions show the Description Type, a text preview') &&
                    text.includes('run the check again to review refreshed evidence.')
                );
            }),
        ).toBeInTheDocument();
    });
    it('documents exact-match bulk acceptance for ROR affiliation suggestions', () => {
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('Suggested ROR-ID affiliation matches are exact.') &&
                    text.includes('with the same exported creatorName, affiliation, and proposed ROR identifier') &&
                    text.includes('creator name identifiers and affiliation labels stay unchanged.')
                );
            }),
        ).toBeInTheDocument();
    });

    it('hides assistance documentation for curators', () => {
        render(<Docs userRole="curator" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        expect(screen.queryByText('Metadata Enrichment Assistance')).not.toBeInTheDocument();
    });

    it('mentions the assessment FAIR sidebar summary for all assessment roles', () => {
        render(<Docs userRole="admin" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('Assessment entry shows the current average FAIR score summary in the format Resources / IGSNs');
            }),
        ).toBeInTheDocument();
    });

    it('documents score-causal FAIR opportunity guidance for Resources and physical-sample IGSNs', () => {
        render(<Docs userRole="admin" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.getByText('Improvement Guidance')).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('Admins see both Curator actions and ERNIE administrator actions') &&
                    text.includes('without a redundant actor label') &&
                    text.includes('administrator-only guidance is not sent to them')
                );
            }),
        ).toBeInTheDocument();
        expect(screen.getByText(/Resource and IGSN rankings are always displayed as separate cards, one below the other/)).toBeInTheDocument();
        expect(
            screen.getByText(
                (_, element) =>
                    element?.tagName === 'P' &&
                    (element.textContent?.includes('A DOI assessment before its landing page is published is marked') ?? false),
            ),
        ).toHaveTextContent('F-UJI details');
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('physical-sample IGSNs use separate guidance') &&
                    text.includes('instead of asking you to add digital-file metadata')
                );
            }),
        ).toBeInTheDocument();
    });

    it('shows curators the read-only Assessment documentation and role-appropriate navigation', () => {
        render(<Docs userRole="curator" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.getByText('FAIR Assessment Dashboard')).toBeInTheDocument();
        expect(screen.getByText('Review current results')).toBeInTheDocument();
        expect(screen.getByText(/Curators have read-only access to the latest results/)).toBeInTheDocument();
        expect(screen.queryByText('Start a check')).not.toBeInTheDocument();
        expect(screen.getByText(/Curators do not see this link because Assistance is restricted to Admins and Group Leaders/)).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('Curators reach it from the normal Tools section');
            }),
        ).toBeInTheDocument();
    });

    it('documents persistent IGSN community filtering for all physical-sample users', async () => {
        const { user } = renderDocsPage('beginner');
        await openPhysicalSamplesTab(user);

        expect(screen.getByRole('heading', { name: 'Filtering by Community', level: 4 })).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('dropdown lists only Communities assigned to at least one IGSN') &&
                    text.includes('Without Community') &&
                    text.includes('search, IGSN prefix, workflow status, sorting, and pagination')
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('remembers the selected Community or Without Community in this browser') &&
                    text.includes('A Community supplied in the URL takes precedence') &&
                    text.includes('clearing all filters removes the saved selection')
                );
            }),
        ).toBeInTheDocument();
    });

    it('documents composable DOI and Community Assessment filters for curators', () => {
        render(<Docs userRole="curator" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.getByText('Filter Assessment Results')).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('The Community dropdown lists only communities represented by stored assessment results');
            }),
        ).toBeInTheDocument();
        expect(screen.getByText(/starting a check still assesses its full selected scope/i)).toBeInTheDocument();
    });

    it('shows group leaders the Assessment run workflow and documents both default Resource ranking filters', () => {
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.getByText('Start a check')).toBeInTheDocument();
        expect(screen.getByText('Monitor progress')).toBeInTheDocument();
        expect(screen.getByText('Resume or cancel a paused run')).toBeInTheDocument();
        expect(screen.getByText(/These actions are available only to Admins and Group Leaders/)).toBeInTheDocument();
        expect(screen.getByText(/returning to Assessment reconnects to the same progress automatically/)).toBeInTheDocument();
        expect(screen.getByText(/apply the current service settings and continue the same snapshot/)).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('external landing page are excluded from the Resource ranking by default') &&
                    text.includes('applies this filter before it selects the 10 lowest scores') &&
                    text.includes('does not change the IGSN ranking')
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('Draft or Review status are also excluded from the Resource ranking by default') &&
                    text.includes('applied before the 10 lowest scores are selected') &&
                    text.includes('does not change the IGSN ranking, scope summaries, or sidebar averages')
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('Open in Data Editor') &&
                    text.includes('Admins and Group Leaders also see Check Assistant') &&
                    text.includes('opens Assistance with that exact DOI filter')
                );
            }),
        ).toBeInTheDocument();
    });

    it('keeps Assessment documentation hidden from beginners', () => {
        render(<Docs userRole="beginner" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.queryByText('FAIR Assessment Dashboard')).not.toBeInTheDocument();
    });

    it('documents the admin and group leader workspace switcher', () => {
        render(<Docs userRole="admin" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('Workspace Switcher: Use Curation for day-to-day metadata work');
            }),
        ).toBeInTheDocument();
    });

    it('does not explain restricted workspace navigation to beginners', () => {
        renderDocsPage('beginner');
        expect(screen.queryByText(/Workspace Switcher:/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Assessment entry shows/)).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Validate and save in ERNIE without DataCite' })).toHaveAttribute(
            'href',
            '/docs?tab=datasets&section=editor-validate',
        );
    });

    it('hides privileged guidance throughout the beginner documentation', async () => {
        const { user } = renderDocsPage('beginner');

        expect(screen.queryByText(/Admins and Group Leaders also have a Data Editor Settings entry/)).not.toBeInTheDocument();

        await openDatasetsTab(user);
        expect(screen.queryByText(/Administrators can configure which resource types/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Administrators and Group Leaders can manage the list of available communities/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Curators and above can also delete draft landing pages/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Selecting the badge opens and copies the tokenized landing-page preview link/)).not.toBeInTheDocument();

        await openPhysicalSamplesTab(user);
        expect(screen.queryByText(/Administrators can delete the selected IGSNs/)).not.toBeInTheDocument();
    });

    it('describes the current authenticated header navigation behavior', () => {
        render(<Docs userRole="admin" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('On screens narrower than 768px, the complete authenticated page header stays at the top while you scroll') &&
                    text.includes('the button that opens the main sidebar remains available on long pages') &&
                    text.includes('At 768px and above, the left sidebar remains available and the header continues to scroll normally')
                );
            }),
        ).toBeInTheDocument();
    });

    it('displays beginner role indicator in header', () => {
        render(<Docs userRole="beginner" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        // The header shows the user's role (may appear multiple times)
        expect(screen.getAllByText('beginner').length).toBeGreaterThan(0);
    });

    it('does not show beginner notice for curator role', () => {
        render(<Docs userRole="curator" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        // Curator role should be shown (may appear multiple times)
        expect(screen.getAllByText('curator').length).toBeGreaterThan(0);
    });

    it('links to API documentation', () => {
        render(<Docs userRole="curator" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        const link = screen.getByText('View API Documentation');
        expect(link).toHaveAttribute('href', '/api/v1/doc');
    });

    it('documents API 1.2 vocabulary visibility and the shared download URL', () => {
        render(<Docs userRole="curator" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.getByText(/OpenAPI 3\.2\.1/i)).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Controlled vocabularies in API 1.2' })).toBeInTheDocument();
        expect(screen.getByText('/api/v1/elmo/vocabularies/visibility')).toBeInTheDocument();
        expect(screen.getByText('/api/v1/elmo-msl/vocabularies/visibility')).toBeInTheDocument();
        expect(screen.getByText('/api/v1/vocabularies/data/gcmd-platforms')).toBeInTheDocument();
        expect(screen.getByText(/marks the 1\.1 vocabulary endpoints as deprecated/i)).toBeInTheDocument();
    });

    it('documents personal settings through the user menu and route-specific settings pages', () => {
        render(<Docs userRole="beginner" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.getByText(/Open the user menu from your avatar/i)).toBeInTheDocument();
        expect(screen.getAllByText('/settings/profile').length).toBeGreaterThan(0);
        expect(screen.getByText('/settings/password')).toBeInTheDocument();
        expect(screen.getByText('/settings/appearance')).toBeInTheDocument();
    });

    it('documents the current Add User entry point and Create User submit action', () => {
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        expect(screen.getByText('"Add User"')).toBeInTheDocument();
        expect(screen.getByText('"Create User"')).toBeInTheDocument();
    });
    it('documents the current metadata schema and legacy ELMO envelope format', async () => {
        const { user } = renderDocsPage('beginner');

        expect(screen.getByText(/DataCite v4\.7 metadata editor/i)).toBeInTheDocument();

        await openDatasetsTab(user);

        expect(screen.getByText(/legacy DataCite 4\.6 \+ ISO envelope format/i)).toBeInTheDocument();
        expect(screen.getByText(/DataCite Metadata Schema 4\.7/i)).toBeInTheDocument();
    });

    it('documents description language versions in the Data Editor', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByText('Managing Description Types and Language Versions')).toBeInTheDocument();
        expect(screen.getByText('Add language version')).toBeInTheDocument();
        expect(screen.getByText('Remove version')).toBeInTheDocument();
        expect(screen.getByText(/Tabs containing validation errors display a red error indicator/i)).toBeInTheDocument();
        expect(screen.getByText(/at least one non-empty Abstract with a maximum of 17,500 characters/i)).toBeInTheDocument();
        expect(screen.queryByText(/Abstract with 50 to 17,500 characters/i)).not.toBeInTheDocument();
    });

    it('documents opening resources from the resources table row', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('Click anywhere else on a resource row to open that resource in the Data Editor in a new browser tab.');
            }),
        ).toBeInTheDocument();

        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('Whenever exactly one resource is being opened') && text.includes('shows a warning');
            }),
        ).toBeInTheDocument();

        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('browser blocks editor tabs') && text.includes('direct links for the blocked resources');
            }),
        ).toBeInTheDocument();
    });

    it('hides controlled keywords section when all vocabulary families are disabled', async () => {
        const { user } = renderDocsPage(
            'beginner',
            createEditorSettings({
                features: {
                    hasActiveGcmd: false,
                    hasActiveMsl: false,
                    hasActiveChronostrat: false,
                    hasActiveGemet: false,
                    hasActiveAnalyticalMethods: false,
                    hasActiveEuroSciVoc: false,
                    hasActiveSimpleLithology: false,
                },
            }),
        );

        await openDatasetsTab(user);

        expect(screen.queryByText('Controlled Vocabularies')).not.toBeInTheDocument();
    });

    it('shows only the enabled controlled vocabulary families', async () => {
        const { user } = renderDocsPage(
            'beginner',
            createEditorSettings({
                thesauri: {
                    scienceKeywords: false,
                    platforms: false,
                    instruments: false,
                    chronostratigraphy: false,
                    gemet: false,
                    analyticalMethods: false,
                    euroSciVoc: true,
                    simpleLithology: false,
                },
                features: {
                    hasActiveGcmd: false,
                    hasActiveMsl: false,
                    hasActiveChronostrat: false,
                    hasActiveGemet: false,
                    hasActiveAnalyticalMethods: false,
                    hasActiveEuroSciVoc: true,
                    hasActiveSimpleLithology: false,
                },
            }),
        );

        await openDatasetsTab(user);

        expect(screen.getByText('Controlled Vocabularies')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: /European Science Vocabulary \(EuroSciVoc\)/i })).toBeInTheDocument();
        expect(screen.queryByText('NASA GCMD Keywords')).not.toBeInTheDocument();
    });

    it('documents the responsive controlled vocabulary tabs', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByText(/On smaller screens, inactive vocabularies use distinct icons/i)).toHaveTextContent(
            'On very narrow screens, the active vocabulary name appears directly below the icon row.',
        );
        expect(screen.getByText(/A green dot marks vocabularies that contain selected keywords/i)).toBeInTheDocument();
    });

    it('shows editor settings for group_leader', () => {
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        // 'Editor Configuration' is the unique h3 inside the Editor Settings section
        expect(screen.getByText('Editor Configuration')).toBeInTheDocument();
    });

    it.each(['group_leader', 'admin'] as const)('documents the editor settings accordion and save behavior for %s', (role) => {
        renderDocsPage(role);

        const settings = screen.getByRole('heading', { name: 'Page Layout and Saving' }).closest('section');
        expect(settings).toHaveTextContent('reduced motion enabled on your device, settings sections open and close immediately');
        expect(screen.getByText(/All sections start collapsed/i)).toBeInTheDocument();
        expect(screen.getByText(/All sections start collapsed/i)).toHaveTextContent('on each new visit or full page reload');
        expect(screen.getByText(/Multiple sections can stay open independently/i)).toBeInTheDocument();
        expect(screen.getByText(/expand or collapse all settings cards/i)).toHaveTextContent('same icons and tooltips as the editor');
        expect(screen.getByText(/Open sections remain open after saving and partial updates/i)).toBeInTheDocument();
        expect(screen.getByText(/Unsaved values remain intact when you switch sections/i)).toBeInTheDocument();
        expect(screen.getByText(/editor tables and activation controls use the sticky/i)).toHaveTextContent('Save changes');
        expect(screen.getByText(/Adding or deleting/i)).toHaveTextContent('Landing Page Domains');
        expect(screen.getByText(/Adding or deleting/i)).toHaveTextContent('Communities');
        expect(settings).toHaveTextContent('Update Now starts a background download immediately');
        expect(settings).toHaveTextContent('A completed download or a saved version change updates only the affected row');
        expect(settings).toHaveTextContent('You keep your open sections, scroll position, and unsaved activation settings');
        expect(settings).toHaveTextContent('Use Save changes to apply those settings');
    });

    it('hides editor settings for curator', () => {
        render(<Docs userRole="curator" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        // Editor Configuration is the h3 inside the Editor Settings section
        expect(screen.queryByText('Editor Configuration')).not.toBeInTheDocument();
    });

    it('documents persistent IGSN page sizing and page controls for all physical-sample users', async () => {
        const { user } = renderDocsPage('beginner');
        await openPhysicalSamplesTab(user);

        expect(screen.getByRole('heading', { name: 'Pagination', level: 4 })).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('Choose 10, 100, or 1000 entries') &&
                    text.includes('Rows per page') &&
                    text.includes('Top-level samples per page') &&
                    text.includes('Matches per page') &&
                    text.includes('stores this choice only in the current browser') &&
                    text.includes('returns to the first page')
                );
            }),
        ).toBeInTheDocument();
        expect(screen.getByText(/first, previous, next, or last page/i)).toBeInTheDocument();
        expect(screen.getByText(/Collapsing a branch clears the selection of its hidden descendants/i)).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Bulk Actions for up to 1000 IGSNs', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/starts a persistent background run/i)).toBeInTheDocument();
        expect(
            screen.getByText(/registers each parent before its children, and the limit of 1,000 applies to manually selected samples/i),
        ).toBeInTheDocument();
        expect(screen.getByText(/close the progress dialog, navigate away, or close the browser without stopping the run/i)).toBeInTheDocument();
        expect(screen.getByText(/Closing the finished preview saves the simulation result/i)).toBeInTheDocument();
        expect(screen.getByText(/send review links to invite their ContactPerson contributors/i)).toBeInTheDocument();
    });

    it('shows landing pages documentation for beginner training', async () => {
        const user = userEvent.setup();
        render(<Docs userRole="beginner" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        // Switch to Datasets tab where Landing Pages lives
        const datasetsTab = screen.getByRole('tab', { name: /Datasets/i });
        await user.click(datasetsTab);
        // Verify tab switched by checking Datasets-only content is rendered
        expect(screen.getByText('Uploading DataCite Files')).toBeInTheDocument();
        // Beginners can set up landing pages as part of the training workflow
        expect(screen.getByText('Creating Landing Pages')).toBeInTheDocument();
        expect(screen.getByText(/Beginner users can create, edit, preview, and publish landing pages/i)).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Tombstone Landing Pages', level: 3 })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Activating a Tombstone', level: 4 })).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Restoring a Resource', level: 4 })).not.toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Expanding Citation Authors', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/keyboard focus stays on the control in both states/i)).toBeInTheDocument();
        expect(screen.getByText(/copy action uses whichever compact or expanded citation is currently visible/i)).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Legacy Creator and Contact Consolidation', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/same stored entity or valid ORCID/i)).toBeInTheDocument();
        expect(screen.getByText(/Ambiguous names and conflicting ORCIDs remain separate/i)).toBeInTheDocument();
        expect(screen.getByText(/Contact messages still use the email and route of the actual contact row/i)).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'License Display', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/Creative Commons Attribution 4\.0 International \(CC BY 4\.0\)/i)).toBeInTheDocument();
    });

    it.each<UserRole>(['beginner', 'curator', 'group_leader', 'admin'])(
        'makes ISO JSON availability and preview limitations discoverable for %s users',
        async (role) => {
            const { user } = renderDocsPage(role);
            await openDatasetsTab(user);

            const section = screen.getByRole('heading', { name: 'Downloading Metadata', level: 4 }).closest('section');
            expect(section).toHaveTextContent('ISO/TR 19115-4');
            expect(section).toHaveTextContent('No separate activation is needed');
            expect(section).toHaveTextContent('Computational Notebook');
            expect(section).toHaveTextContent('IGSNs and Physical Objects do not offer ISO JSON');
            expect(section).toHaveTextContent('does not claim support for the entire ISO metadata model');
            expect(section).toHaveTextContent('IGSN Core 2.0');
            expect(section).toHaveTextContent('without Geo or Bio extensions');
            expect(section).toHaveTextContent('validates each file before download');

            const preview = screen.getByRole('heading', { name: 'Metadata Downloads in Previews', level: 4 }).nextElementSibling;
            expect(preview).toHaveTextContent('ISO XML and ISO JSON');
            expect(preview).toHaveTextContent('available after registration with DataCite');
            expect(section).not.toHaveTextContent('ISO19115_JSON_ENABLED');
        },
    );

    it('explains what happens to long titles', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByText(/A title can have up to 255 characters/i)).toHaveTextContent('Longer titles from imported files are kept');
        expect(screen.getByText(/Titles with more than 1,000 characters are shortened/i)).toHaveTextContent(
            'the import hub shows a warning with the original title',
        );
    });

    it('explains which impossible values Validate rejects', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        const yearHelp = screen.getByText(/The year must be between 1900 and next year/i);
        expect(yearHelp).toHaveTextContent('With Embargoed access, it can be as late as the year of the Available date');
        expect(screen.getByText(/bounds for bounding boxes/i)).toHaveTextContent(
            'Validate rejects a minimum latitude that is greater than the maximum latitude',
        );
        expect(screen.getByText(/entries of type DOI that are not a DOI/i)).toHaveTextContent('Correct the identifier or choose another type');
    });

    it('documents forthcoming publications and independent version notices for dataset users', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByRole('heading', { name: 'Adding a Forthcoming Publication without a DOI', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/Add forthcoming publication/i)).toBeInTheDocument();
        expect(screen.getByText(/Leave the identifier and identifier type empty instead of inventing a placeholder DOI/i)).toBeInTheDocument();
        expect(screen.getByText(/Updating the existing item preserves its metadata and avoids a duplicate relation/i)).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Newer-Version and Superseded Notices', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/It remains visible even when Related Work is collapsed/i)).toBeInTheDocument();
    });

    it('documents consistent controls for expanding landing page metadata lists', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        const heading = screen.getByRole('heading', { name: 'Expanding Long Metadata Lists', level: 4 });
        const sectionContent = heading.nextElementSibling?.textContent ?? '';

        expect(sectionContent).toMatch(/keyword, creator, contributor, and funder lists/i);
        expect(sectionContent).toMatch(/On small screens, long Related Work lists are shortened in the same way/i);
        expect(sectionContent).toMatch(/Show all.*reveal the complete list/i);
        expect(sectionContent).toMatch(/same control consistently reads Show less/i);
    });

    it.each(['curator', 'group_leader', 'admin'] as const)('shows landing page and tombstone workflows for %s', async (userRole) => {
        const user = userEvent.setup();
        render(<Docs userRole={userRole} editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        // Switch to Datasets tab
        const datasetsTab = screen.getByRole('tab', { name: /Datasets/i });
        await user.click(datasetsTab);
        // Verify tab switched and curator sees Landing Pages
        expect(screen.getByText('Uploading DataCite Files')).toBeInTheDocument();
        expect(screen.getByText('Creating Landing Pages')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Activating a Tombstone', level: 4 })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Restoring a Resource', level: 4 })).toBeInTheDocument();
    });

    it('documents the landing page preview action in the Data Editor', async () => {
        const { user } = renderDocsPage('curator');

        await openDatasetsTab(user);

        expect(screen.getAllByText('Preview LP').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Show LP').length).toBeGreaterThan(0);
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('The action bar stays available at the bottom of the window while you move through the form.') &&
                    text.includes('it never covers fields or buttons')
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('From an unpublished record in the Data Editor, click Preview LP in the bottom-right action bar') &&
                    text.includes('automatically opens the preview after you create it.')
                );
            }),
        ).toBeInTheDocument();
    });

    it.each(['beginner', 'curator', 'group_leader', 'admin'] as const)(
        'documents the footer and changelog navigation behavior for the %s editor role',
        async (userRole) => {
            const { user } = renderDocsPage(userRole);

            await openDatasetsTab(user);

            expect(
                screen.getByText((_, element) => {
                    if (element?.tagName !== 'P') {
                        return false;
                    }

                    const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                    return (
                        text.includes('the Data Editor does not show the global footer with the ERNIE version, About, and Legal Notice') &&
                        text.includes('Open Changelog from the sidebar instead')
                    );
                }),
            ).toBeInTheDocument();
        },
    );

    it('documents resource quick actions and grouped delete behavior for curators', async () => {
        const { user } = renderDocsPage('curator');

        await openDatasetsTab(user);

        expect(screen.getByText('Quick Resource Actions')).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('Edit appears in the selection toolbar');
            }),
        ).toBeInTheDocument();
        expect(screen.getByText('Delete Selected Resources')).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('Curators can delete draft, curation, and preview resources.') &&
                    text.includes('Admins and Group Leaders can additionally delete published resources.')
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('published resources require an explicit checkbox that is off by default') &&
                    text.includes('DataCite remains unchanged') &&
                    text.includes('Curators continue to see published resources as protected.')
                );
            }),
        ).toBeInTheDocument();
    });

    it('documents community-filter persistence for beginners', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByRole('heading', { name: 'Filtering by Community', level: 4 })).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                const text = element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    element?.tagName === 'P' &&
                    text.includes('remembers a selected community or Without Community in this browser') &&
                    text.includes('A community supplied in the URL takes precedence') &&
                    text.includes('clearing the community badge or all filters removes the saved selection')
                );
            }),
        ).toBeInTheDocument();
    });

    it('documents resource party search and its result labels for beginners', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByRole('heading', { name: 'Searching by Title, DOI, or People', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/case-insensitive partial matches in DOIs, titles, authors, contributors, institutions/i)).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                const text = element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return element?.tagName === 'P' && text.includes('CP & Author & Contributor') && text.includes('same identity has several roles');
            }),
        ).toBeInTheDocument();
    });

    it('documents the DOI and SPDX semantics of the resource filter for beginners', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByRole('heading', { name: 'Finding Resources Without an SPDX License', level: 4 })).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('regular Resources that have a non-empty DOI but no linked SPDX catalog license') &&
                    text.includes('Imported or unresolved Rights statements and custom licenses do not count') &&
                    text.includes('Physical-sample IGSNs and Resources without a DOI are never shown')
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('active-filter badge and combines with the current search') &&
                    text.includes('remove its badge to clear only this filter while keeping the others') &&
                    text.includes('remains applied when you change sorting or load more results')
                );
            }),
        ).toBeInTheDocument();
    });

    it('documents both review-link workflows, their recipients, and partial results for curators', async () => {
        const { user } = renderDocsPage('curator');

        await openDatasetsTab(user);

        expect(screen.getByText('Send Review Links (Curator and above)')).toBeInTheDocument();
        expect(screen.getByText('Resource in review')).toBeInTheDocument();
        expect(screen.getByText(/It then stays in Draft, also after/)).toHaveTextContent('until you turn the switch on again');
        expect(
            screen.getByText((_, element) => {
                const text = element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    element?.tagName === 'P' &&
                    text.includes('every selected resource has the Review status and a usable preview link') &&
                    text.includes('rejected before any email is queued')
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                const text = element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    element?.tagName === 'P' &&
                    text.includes('Send review link to invite contributors to review resources before publication') &&
                    text.includes('normal invitation workflow') &&
                    text.includes('does not tell recipients that a previous link has changed')
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                const text = element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    element?.tagName === 'P' &&
                    text.includes('Notify changed review link only for contacts who already received a review link') &&
                    text.includes('This separate action sends the migration notice')
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                const text = element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    element?.tagName === 'P' &&
                    text.includes('ContactPerson role and a valid email address receives one separate email per selected resource') &&
                    text.includes('using either the invitation or migration notice') &&
                    text.includes('included as Cc and Reply-To on every message')
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                const text = element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    element?.tagName === 'P' &&
                    text.includes('Missing or invalid ContactPerson addresses are skipped') &&
                    text.includes('reported as failed while eligible recipients and other resources continue')
                );
            }),
        ).toBeInTheDocument();
        expect(screen.getByText('Limit: up to 100 resources per batch and up to 10 send requests per user per minute.')).toBeInTheDocument();
    });

    it('hides resource delete documentation for beginners', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByText('Quick Resource Actions')).toBeInTheDocument();
        expect(screen.getByText(/Beginners do not receive that link in the Resources list/i)).toBeInTheDocument();
        expect(screen.queryByText('Send Review Links (Curator and above)')).not.toBeInTheDocument();
        expect(screen.queryByText('Delete Selected Resources')).not.toBeInTheDocument();
    });
    it('documents beginner test-only bulk DOI actions', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByText('Publish one DOI or update selected metadata')).toBeInTheDocument();
        expect(screen.getByText(/Beginners use the DataCite test environment for both actions/i)).toBeInTheDocument();
    });

    it('shows landing page templates for group leaders', async () => {
        const groupLeaderPage = renderDocsPage('group_leader');
        await openDatasetsTab(groupLeaderPage.user);
        const heading = screen.getByText('Custom Landing Page Templates');
        const sectionContent = heading.parentElement?.textContent ?? '';

        expect(heading).toBeInTheDocument();
        expect(screen.getByText('Additional Information')).toBeInTheDocument();
        expect(sectionContent).toMatch(/Use drag & drop to rearrange modules within a column or move them between the left and right columns/i);
        expect(screen.getByText(/Every Resource module can be placed in either column/i)).toBeInTheDocument();
        expect(screen.getByText(/Each template type only offers the modules intended for its landing pages/i)).toBeInTheDocument();
        expect(sectionContent).toMatch(
            /For IGSN landing pages, each module renders in its own card and can be placed in either column or in Hidden cards/i,
        );
        expect(screen.getByText(/Sample Image displays the locally managed or approved external legacy photo/i)).toBeInTheDocument();
        expect(sectionContent).toMatch(/In every community, Acquisition initially includes Collection Method/i);
        expect(sectionContent).toMatch(/Cards & titles/i);
        expect(sectionContent).toMatch(/move Purpose from General to position 3 in Acquisition/i);
        expect(sectionContent).toMatch(/Drilling starts empty/i);
        expect(sectionContent).toMatch(/Drilling and Sample Image start in Hidden cards/i);
        expect(sectionContent).toMatch(/Sample Family uses the same hierarchy as the IGSN list/i);
        expect(sectionContent).toMatch(/IsPartOf.*HasPart.*unique local sample/i);
        expect(sectionContent).toMatch(/The card stays hidden for a single sample/i);
        expect(sectionContent).toMatch(/Sample Family initially opens only the ancestors needed to reach the current sample/i);
        expect(sectionContent).toMatch(/complete https:\/\/doi\.org\/\.\.\. identifier/i);
        expect(sectionContent).toMatch(/automatic overview stops at zoom level 2/i);
        expect(sectionContent).toMatch(/Version Notice can move between the columns but cannot be hidden/i);
        expect(sectionContent).toMatch(/New and replacement logos must use an exact 9:1 aspect ratio/i);
        expect(sectionContent).toMatch(/between 1080 × 120 and 2700 × 300 px.*recommended size is 1800 × 200 px/i);
        expect(sectionContent).toMatch(/Accepted formats are PNG, JPG\/JPEG, and WebP.*maximum file size of 2 MB/i);
        expect(sectionContent).toMatch(/Existing custom logos with older proportions remain supported until they are replaced/i);
        expect(sectionContent).toMatch(/displays them proportionally without cropping or distortion/i);
        expect(sectionContent).toMatch(/Any replacement must meet the new 9:1 requirements/i);
        expect(sectionContent).not.toMatch(/PNG, JPG, SVG, or WebP/i);
    });

    it('hides landing page templates for curators', async () => {
        const curatorPage = renderDocsPage('curator');
        await openDatasetsTab(curatorPage.user);
        expect(screen.queryByText('Custom Landing Page Templates')).not.toBeInTheDocument();
    });

    it('explains how screen readers describe editor fields to beginners', async () => {
        const { user } = renderDocsPage('beginner');
        await openDatasetsTab(user);

        const workflow = screen.getByRole('heading', { name: 'Curation Workflow', level: 2 }).closest('section');
        expect(workflow).toHaveTextContent('screen reader can read the field label, any help text, and any visible validation messages');
    });

    it('shows related item manager documentation for beginners', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        const manager = screen.getByRole('heading', { name: 'Related Item Manager', level: 2 }).closest('section');
        expect(manager).toHaveTextContent('select one resource, open Actions, and choose Manage Related Items');
        expect(manager).toHaveTextContent('Tab to move forward and Shift+Tab to move back');
        expect(manager).toHaveTextContent('dialog title and Close button stay in view');

        expect(screen.getByText(/Related Items \(DataCite 4\.7/i)).toBeInTheDocument();
        expect(screen.getByText(/You can open this workflow anywhere ERNIE lets you edit a resource\./i)).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes(
                    'On regular Resource landing pages, IsSupplementTo related items appear in the dedicated Key Publication card and IsDocumentedBy related items appear in the Dataset Description card directly after License & Rights.',
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes(
                    'On regular Resource landing pages, IsSupplementTo identifiers appear in the dedicated Key Publication card and IsDocumentedBy identifiers appear in the Dataset Description card.',
                );
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes(
                    'Related Identifiers with a stored citation label show a Copy citation action beside the entry. Visitors can use it to copy the complete stored citation without opening the linked resource.',
                );
            }),
        ).toBeInTheDocument();
    });

    it('documents the empty Related Work and CSV import workflows for curators', async () => {
        const { user } = renderDocsPage('curator');

        await openDatasetsTab(user);

        expect(screen.getByRole('heading', { name: 'Starting with an Empty Related Work List', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/The Citation Label is the first field in each card/i)).toHaveTextContent('drag its resize handle');
        expect(screen.getByText(/Use the link icon beside a DOI/i)).toHaveTextContent('valid SWHID to open its destination in a new tab');
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('Add Related Work') && text.includes('Import CSV') && text.includes('bulk import immediately');
            }),
        ).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('collapse and reopen') && text.includes('Only one card without an identifier') && text.includes('not saved');
            }),
        ).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'DOI and URL Citation Labels', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/preprints receive APA 7 citations/i)).toBeInTheDocument();
        expect(screen.getByText(/a manually entered label takes precedence/i)).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'CSV Bulk Import', level: 4 })).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('identifier and relation_type') && text.includes('identifier_type is optional') && text.includes('Download Example')
                );
            }),
        ).toBeInTheDocument();
        expect(screen.getByText(/Other exact duplicates are skipped/i)).toBeInTheDocument();
        expect(screen.getByText(/Comma and semicolon files are supported/i)).toHaveTextContent('In Excel, save the worksheet as CSV UTF-8 (.csv)');
        expect(screen.getByText(/To apply a CSV label to earlier records/i)).toHaveTextContent('Save Draft or Validate');
    });

    it('hides resource types documentation when no resource types are active', async () => {
        const { user } = renderDocsPage(
            'beginner',
            createEditorSettings({
                features: {
                    hasActiveResourceTypes: false,
                },
            }),
        );

        await openDatasetsTab(user);

        expect(screen.queryByText('Selecting Resource Types')).not.toBeInTheDocument();
    });

    it('hides licenses documentation when no licenses are active', async () => {
        const { user } = renderDocsPage(
            'beginner',
            createEditorSettings({
                features: {
                    hasActiveLicenses: false,
                },
            }),
        );

        await openDatasetsTab(user);

        expect(screen.queryByText('Assigning Licenses')).not.toBeInTheDocument();
    });

    it('hides optional title type examples when title types are disabled', async () => {
        const { user } = renderDocsPage(
            'beginner',
            createEditorSettings({
                features: {
                    hasActiveTitleTypes: false,
                },
            }),
        );

        await openDatasetsTab(user);

        expect(screen.getByText('Main Title')).toBeInTheDocument();
        expect(screen.queryByText('Alternative Title')).not.toBeInTheDocument();
        expect(screen.queryByText('Subtitle')).not.toBeInTheDocument();
        expect(screen.queryByText('Translated Title')).not.toBeInTheDocument();
    });

    it('documents the update metadata DOI action label in the ORCID pre-flight section', async () => {
        const user = userEvent.setup();
        render(<Docs userRole="curator" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);

        await user.click(screen.getByRole('tab', { name: /Datasets/i }));

        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('when you confirm Publish DOI and landing page or Update metadata.');
            }),
        ).toBeInTheDocument();
    });

    it('documents role-dependent DOI editing before and after publication', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByRole('heading', { name: 'Editing the Resource DOI', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/Admins, Group Leaders, and Curators can enter, replace, or remove the DOI/i)).toBeInTheDocument();
        expect(screen.getByText(/Beginners cannot change the DOI field of a saved resource/i)).toBeInTheDocument();
        expect(screen.getByText(/A public landing page may be prepared before DOI registration/i)).toBeInTheDocument();
        expect(
            screen.getByText(/Once a resource has both a DOI and a public landing page, only Admins can change or remove that DOI/i),
        ).toBeInTheDocument();
    });

    it('shows the beginner note for test DOI registration only', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByText(/Beginners always register through the DataCite test API/i)).toBeInTheDocument();
    });

    it('documents DataCite mode, endpoints, prefixes, and the beginner forced-test state', async () => {
        const { user } = renderDocsPage('beginner', defaultEditorSettings, {
            ...defaultDataCite,
            isTestModeForcedForUser: true,
        });

        await openDatasetsTab(user);

        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') {
                    return false;
                }

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return text.includes('Current mode: Test.');
            }),
        ).toBeInTheDocument();
        expect(screen.getByText('https://api.test.datacite.org')).toBeInTheDocument();
        expect(screen.getByText('10.83279, 10.83186, 10.83114')).toBeInTheDocument();
        expect(screen.getByText('https://api.datacite.org')).toBeInTheDocument();
        expect(screen.getByText('10.5880, 10.1594, 10.14470')).toBeInTheDocument();
        expect(screen.getByText(/ERNIE is currently forcing test mode for your account/i)).toBeInTheDocument();
    });

    it('documents the current funding reference editor fields', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByText('Funder Name:')).toBeInTheDocument();
        expect(screen.getByText('Funder Identifier:')).toBeInTheDocument();
        expect(screen.getByText('Show award details:')).toBeInTheDocument();
        expect(screen.getByText('Award/Grant Number:')).toBeInTheDocument();
        expect(screen.getByText('Award URI:')).toBeInTheDocument();
        expect(screen.getByText('Award Title:')).toBeInTheDocument();
    });

    it('documents the Save Draft editor URL in the dataset workflow', async () => {
        const { user } = renderDocsPage('beginner');
        await openDatasetsTab(user);

        const saveDraft = screen.getByText('"Save Draft"', { selector: 'strong' }).closest('li');
        expect(saveDraft).toHaveTextContent('The editor stays open');
        expect(saveDraft).toHaveTextContent('/editor?resourceId=...');
        expect(saveDraft).toHaveTextContent('bookmark or share it');
        expect(saveDraft).toHaveTextContent('Save Draft becomes available again after');
        expect(saveDraft).toHaveTextContent('the button is called Save Changes and the resource stays in Review');
    });

    it.each(['beginner', 'curator', 'group_leader', 'admin'] as const)(
        'documents unsaved editor changes and autosave recovery for %s',
        async (role) => {
            const { user } = renderDocsPage(role);
            await openDatasetsTab(user);

            expect(screen.getByRole('heading', { name: 'Unsaved Changes and Automatic Drafts' })).toBeInTheDocument();
            const autosave = screen.getByText(/After you enter a Main Title, the editor attempts to save/).closest('p');
            expect(autosave).toHaveTextContent('about every minute');
            expect(autosave).toHaveTextContent('/editor?resourceId=...');
            expect(autosave).toHaveTextContent('first successful automatic save');

            const warning = screen.getByText(/If metadata or landing-page setup changes are still unsaved/).closest('p');
            expect(warning).toHaveTextContent('log out');
            expect(warning).toHaveTextContent('Closing the tab or reloading');
            expect(warning).toHaveTextContent('failed saves');
            expect(warning).toHaveTextContent('landing-page setup is saving, its fields are temporarily locked');
            expect(warning).toHaveTextContent('If the save fails, your entries remain');
        },
    );

    it('documents how to manage description language versions', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByRole('heading', { name: 'Managing Description Types and Language Versions', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/Each group can contain several language versions/i)).toBeInTheDocument();
        expect(screen.getByText('Add Description Type')).toBeInTheDocument();
        expect(screen.getByText('Add language version')).toBeInTheDocument();
        expect(screen.getByText('No language specified')).toBeInTheDocument();
        expect(screen.getByText('Remove version')).toBeInTheDocument();
        expect(screen.getByText('Series Information:')).toBeInTheDocument();
    });

    it('explains how to search, inspect a profile and select an ORCID for an author or contributor', async () => {
        const { user } = renderDocsPage('beginner');
        await openDatasetsTab(user);

        const section = screen.getByRole('heading', { name: 'ORCID Integration' }).closest('section');
        expect(section).toHaveTextContent('press Enter in the search field or select Search');
        for (const example of ['Ehrmann', 'Holger Ehrmann', 'Ehrmann, Holger', 'Ehrmann, Holger, GFZ']) {
            expect(section).toContainElement(screen.getByText(example, { selector: 'code' }));
        }
        expect(section).toHaveTextContent('profile link beside each result opens ORCID.org in a new tab');
        expect(section).toHaveTextContent('click the result or move to it with the arrow keys and press Enter');
    });

    it('keeps dataset field documentation close to the editor accordion order', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        const titles = screen.getByRole('heading', { name: 'Titles', level: 3 });
        const licenses = screen.getByRole('heading', { name: 'Assigning Licenses', level: 3 });
        const authors = screen.getByRole('heading', { name: 'Managing Authors & Contributors', level: 3 });
        const descriptions = screen.getByRole('heading', { name: 'Descriptions', level: 3 });
        const relatedIdentifiers = screen.getByRole('heading', { name: 'Linking Related Resources', level: 3 });
        const relatedItems = screen.getByRole('heading', { name: /Related Items \(DataCite/i, level: 3 });
        const funding = screen.getByRole('heading', { name: 'Acknowledging Funding Sources', level: 3 });
        const portal = screen.getByRole('heading', { name: 'Searching Published Records in the Portal', level: 3 });

        expect(titles.compareDocumentPosition(licenses) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(licenses.compareDocumentPosition(authors) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(authors.compareDocumentPosition(descriptions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(relatedIdentifiers.compareDocumentPosition(relatedItems) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(relatedItems.compareDocumentPosition(funding) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(funding.compareDocumentPosition(portal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('documents unified and responsive portal filtering', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByRole('heading', { name: 'Text Search and Free Keyword Suggestions', level: 4 })).toBeInTheDocument();
        expect(screen.getByText(/Choose a suggestion to add it as an exact keyword chip/i)).toBeInTheDocument();
        const menuHelp = screen.getByText(/the suggestions menu closes when no keywords match or you have already selected every match/i);
        expect(menuHelp).toHaveTextContent('press Enter to search for the text you typed, even when the menu is closed');
        const severalWordsHelp = screen.getByText(/if you enter several words, both portals find the records that contain all of them/i);
        expect(severalWordsHelp).toHaveTextContent('put them in quotation marks, for example "Rock from Ornavasso"');
        expect(severalWordsHelp).toHaveTextContent('The search fields of the Resources List and the IGSNs List');
        expect(
            screen.getByText(/normal text search also finds Authors, Contributors, and Contact Persons by person or institution name/i),
        ).toBeInTheDocument();
        expect(screen.getByText(/stored contact email addresses are not part of the public search/i)).toBeInTheDocument();
        const partyLabelsHelp = screen.getByText((_, element) => {
            if (element?.tagName !== 'P') return false;

            const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

            return (
                text.includes('full labels Contact Person, Author, and Contributor') &&
                text.includes('Results found only through another metadata field do not show a party label')
            );
        });
        expect(partyLabelsHelp).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('The IGSN Portal also searches Local accession number and Local sample name values') &&
                    text.includes('result row shows its field label and the matching value') &&
                    text.includes('Geo*12') &&
                    text.includes('An asterisk alone shows all published IGSNs')
                );
            }),
        ).toBeInTheDocument();
        expect(screen.getByText(/All controlled vocabularies share one hierarchy/i)).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Filter Order and Active Selections', level: 4 })).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                const text = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

                return (
                    text.includes('Filter groups without an active URL filter start collapsed') &&
                    text.includes('Community, Resource Type, Location, Thesaurus Keywords, Publication Year, and Time') &&
                    text.includes(
                        'Community, Sample Type, Material, Classification, Geological Age, Geological Unit, Location, Publication Year, and Time',
                    ) &&
                    text.includes('every group containing an active filter opens automatically')
                );
            }),
        ).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Sorting Results', level: 4 })).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'LI') return false;

                return element.textContent?.replace(/\s+/g, ' ').includes('Relevance is available after you enter a search text') ?? false;
            }),
        ).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Responsive Filters and Views', level: 4 })).toBeInTheDocument();
        expect(
            screen.getByText((_, element) => {
                if (element?.tagName !== 'P') return false;

                return element.textContent?.includes('open the filters in the Filters drawer') ?? false;
            }),
        ).toBeInTheDocument();
    });

    it('makes the Find overview and homepage topic workflows available to beginners', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        expect(screen.getByRole('heading', { name: 'Finding the Right Service', level: 4 })).toBeVisible();
        expect(screen.getByRole('link', { name: 'Find overview' })).toHaveAttribute('href', '/find');
        expect(screen.getByRole('link', { name: 'Data Portal' })).toHaveAttribute('href', '/doi-search');
        expect(screen.getByRole('link', { name: 'IGSN Portal' })).toHaveAttribute('href', '/igsn-search');
        expect(screen.getByRole('heading', { name: 'Exploring Communities', level: 4 })).toBeVisible();
        expect(screen.getByRole('link', { name: 'Find → Communities' })).toHaveAttribute('href', '/communities');
        const catalogue = screen.getByRole('link', { name: 'local Communities catalogue' });
        expect(catalogue).toHaveAttribute('href', '/communities');
        expect(catalogue.closest('p')).toHaveTextContent('select Communities on the Find overview or under Services on the homepage');
        expect(screen.getByRole('link', { name: 'Community Descriptions' })).toHaveAttribute('href', '/communities/description');
        const heading = screen.getByRole('heading', { name: 'Starting with a Science Topic', level: 4 });
        expect(screen.getByRole('link', { name: 'GFZ Data Services homepage' })).toHaveAttribute('href', '/');
        expect(screen.getByRole('link', { name: 'Volcanism' })).toHaveAttribute('href', '/doi-search?topic=volcanism');
        const content = heading.parentElement?.textContent?.replace(/\s+/g, ' ');
        expect(content).toContain('open Find and select Overview');
        expect(content).toContain('Data Portal, Communities, and IGSN Portal');
        expect(content).toContain('Each hexagon opens the Data Portal with that community selected');
        expect(content).toContain('several descriptions can stay open together');
        expect(content).toContain('opens and focuses the corresponding heading automatically');
        expect(content).toContain('On smaller screens, open the menu and select Overview in the Find group');
        expect(content).toContain('Science topic panel below the search field');
        expect(content).toContain('open the Filters drawer to find this panel');
        expect(content).toContain('the topic remains active and combines with those selections');
        expect(content).toContain('Result counts, map features, and cluster members use the same active topic');
        expect(content).toContain('panning and zooming the map keeps the topic selected');
        expect(content).toContain('remove only the topic while keeping the search and other filters');
        expect(content).toContain('Use Clear to reset all filters, including the topic');
        expect(content).toContain('they are not filters in the IGSN Portal');
    });

    it('documents the English portal basemap and its unavailable state for beginners', async () => {
        const { user } = renderDocsPage('beginner');

        await openDatasetsTab(user);

        const heading = screen.getByRole('heading', { name: 'Exploring Results on the Map', level: 4 });
        const sectionContent = heading.parentElement;

        expect(sectionContent?.textContent).toMatch(/background map is provided by OpenFreeMap/i);
        expect(sectionContent?.textContent).toMatch(/prefers English labels for countries, regions, cities, roads/i);
        expect(sectionContent?.textContent).toMatch(/Where no English label is available, the local OpenStreetMap name is shown/i);
        expect(sectionContent?.textContent).toMatch(/reload the page later or contact support/i);
        const coverage = screen.getByRole('heading', { name: 'Reading Coverage Descriptions on the Map', level: 4 }).nextElementSibling;
        expect(coverage?.textContent).toMatch(/light or dark theme/i);
        expect(coverage?.textContent).toMatch(/in English when available and uses the local name otherwise/i);
        expect(coverage?.textContent).toMatch(/still select markers and shapes/i);
    });

    it('documents the current schema version for IGSN exports', async () => {
        const { user } = renderDocsPage('beginner');

        await openPhysicalSamplesTab(user);

        expect(screen.getByText(/DataCite Schema 4\.7 before download/i)).toBeInTheDocument();
    });

    it('documents protected current and original IGSN repository contacts for beginners', async () => {
        const { user } = renderDocsPage('beginner');

        await openPhysicalSamplesTab(user);

        expect(screen.getByRole('heading', { name: 'Contacting an IGSN Repository' })).toBeInTheDocument();
        expect(screen.getByText(/select the envelope button next to a repository contact/i)).toBeInTheDocument();
        expect(screen.getByText(/Contact current repository/)).toBeInTheDocument();
        expect(screen.getByText(/Contact original repository/)).toBeInTheDocument();
        expect(screen.getByText(/keeps the repository email address on the server and never exposes it/i)).toBeInTheDocument();
        expect(screen.getByText(/shown only when the corresponding metadata contains a complete, valid email address/i)).toBeInTheDocument();
    });

    it('explains the separators between the levels of a rock classification in an IGSN CSV', async () => {
        const { user } = renderDocsPage('beginner');

        await openPhysicalSamplesTab(user);

        const levelsHelp = screen.getByText(/ERNIE also accepts a hyphen between the levels/i);
        expect(levelsHelp).toHaveTextContent('such as Metamorphic>Granulite');
        expect(levelsHelp).toHaveTextContent('saves Metamorphic-Granulite as Metamorphic>Granulite');
    });

    it('explains which values the IGSN CSV import rejects and that a missing parent is only a warning', async () => {
        const { user } = renderDocsPage('beginner');

        await openPhysicalSamplesTab(user);

        expect(screen.getByText(/Coordinates in decimal degrees/i)).toHaveTextContent('from -90 to 90 and from -180 to 180');
        expect(screen.getByText(/The maximum depth must not be lower than the minimum depth/i)).toBeInTheDocument();
        expect(screen.getByText(/neither in ERNIE nor in the file/i)).toHaveTextContent(
            'the sample is still imported and the Import Hub shows a warning',
        );
        expect(screen.getByText(/reversed depth or date range/i)).toHaveTextContent('lists every affected row with its column');
    });

    it('shows IGSN administration for admins', async () => {
        const adminPage = renderDocsPage('admin');
        await openPhysicalSamplesTab(adminPage.user);
        expect(screen.getByText('Bulk Delete')).toBeInTheDocument();
    });

    it('hides IGSN administration for group leaders', async () => {
        const groupLeaderPage = renderDocsPage('group_leader');
        await openPhysicalSamplesTab(groupLeaderPage.user);
        expect(screen.queryByText('Bulk Delete')).not.toBeInTheDocument();
    });

    it('shows thesaurus update actions for admin in editor settings', () => {
        render(<Docs userRole="admin" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        expect(screen.getByText('Check for updates by comparing local vs. remote counts')).toBeInTheDocument();
        expect(screen.getByText('Trigger vocabulary updates with one click')).toBeInTheDocument();
        expect(screen.getByText('Trigger background downloads of the full vocabulary data')).toBeInTheDocument();
    });

    it('shows thesaurus update actions for group_leader in editor settings', () => {
        render(<Docs userRole="group_leader" editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        expect(screen.getByText('Check for updates by comparing local vs. remote counts')).toBeInTheDocument();
        expect(screen.getByText('Trigger vocabulary updates with one click')).toBeInTheDocument();
        expect(screen.getByText('Trigger background downloads of the full vocabulary data')).toBeInTheDocument();
    });
    it('explains editor registration and resource metadata updates as separate external actions', async () => {
        const { user } = renderDocsPage('beginner');
        await openDatasetsTab(user);

        const register = document.getElementById('editor-register')?.closest('article');
        expect(register?.textContent).toMatch(/checks the saved DOI state but sends no write/);
        expect(register?.textContent).toMatch(/publishes and checks the landing page/);

        const editorUpdate = document.getElementById('editor-update-metadata')?.closest('article')?.textContent;
        expect(editorUpdate).toMatch(/missing or in draft.*offers Publish DOI and landing page/);
        expect(editorUpdate).toContain('the update or publication you explicitly confirmed');
        expect(editorUpdate).toContain('without changing DOI visibility');

        expect(document.getElementById('curation-workflow')?.textContent).toMatch(
            /missing at DataCite or in draft.*Publish DOI and landing page\. Confirm that action to publish the assigned DOI/,
        );

        for (const id of ['editor-register', 'editor-update-metadata']) {
            const action = document.getElementById(id)?.closest('article');
            expect(action?.textContent).toMatch(/successful local save remains stored/i);
            expect(action?.textContent).toMatch(/\(503\).*external update is unconfirmed; wait briefly and retry/);
            expect(action?.textContent).toMatch(/\(409\), reload the resource, review its latest metadata, then confirm again/);
        }

        const update = screen.getByRole('heading', { name: 'Update metadata', level: 3 }).closest('article');
        expect(update?.textContent).toMatch(/batch never creates DOIs/);
        expect(update?.textContent).toMatch(/batch may report partial success/);
    });

    it('filters action content, navigation, and search with the supplied capabilities', async () => {
        const capabilities = {
            registerDoi: false,
            sendReviewLinks: false,
            deleteResources: false,
            deletePublishedResources: false,
            manageLandingPages: false,
            updateDataCiteUrls: false,
            manageUsers: false,
            accessEditorSettings: false,
        };
        const user = userEvent.setup();
        render(<Docs userRole="beginner" capabilities={capabilities} editorSettings={defaultEditorSettings} dataCite={defaultDataCite} />);
        await openDatasetsTab(user);

        expect(screen.queryByRole('heading', { name: 'Publish DOI and landing page', level: 3 })).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Update metadata', level: 3 })).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Send review link', level: 3 })).not.toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Import old resources', level: 3 })).not.toBeInTheDocument();

        await user.type(screen.getByRole('searchbox', { name: 'Search documentation' }), 'Notify changed review link');
        expect(screen.getByRole('status')).toHaveTextContent('0 results');
        expect(screen.queryByRole('link', { name: 'Notify changed review link' })).not.toBeInTheDocument();
    });

    it('opens the bulk landing page action in the physical samples tab for a beginner', async () => {
        window.history.replaceState(null, '', '/docs?tab=physical-samples&section=igsns-setup-landing-pages');
        renderDocsPage('beginner');

        const heading = screen.getByRole('heading', { name: 'Set up landing pages' });
        await waitFor(() => expect(heading).toHaveFocus());
        expect(screen.getByRole('tab', { name: /Physical Samples/i })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText(/New pages are drafts by default/)).toBeInTheDocument();
    });

    it('explains the community assignment of IGSNs to a beginner', async () => {
        window.history.replaceState(null, '', '/docs?tab=physical-samples&section=igsns-assign-community');
        renderDocsPage('beginner');

        const heading = screen.getByRole('heading', { name: 'Assign community' });
        await waitFor(() => expect(heading).toHaveFocus());
        expect(screen.getByText(/Replaces the previous community of every selected IGSN/)).toBeInTheDocument();
    });

    it('opens a permitted action deep link in its tab and focuses its heading', async () => {
        window.history.replaceState(null, '', '/docs?tab=datasets&section=resources-update-metadata');
        renderDocsPage('curator');

        expect(screen.getByRole('tab', { name: /Datasets/i })).toHaveAttribute('aria-selected', 'true');
        const heading = screen.getByRole('heading', { name: 'Update metadata', level: 3 });
        await waitFor(() => expect(heading).toHaveFocus());
        expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby');
    });

    it('redirects an inaccessible action deep link to a visible section', async () => {
        window.history.replaceState(null, '', '/docs?tab=datasets&section=resources-review-migration');
        renderDocsPage('beginner');

        await waitFor(() => expect(window.location.search).toContain('section=editor-actions'));
        expect(screen.queryByRole('heading', { name: 'Notify changed review link', level: 3 })).not.toBeInTheDocument();
    });
});

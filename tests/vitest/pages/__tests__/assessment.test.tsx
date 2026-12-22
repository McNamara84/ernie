import '@testing-library/jest-dom/vitest';

import { fireEvent } from '@testing-library/react';
import { render, screen } from '@tests/vitest/utils/render';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AssessmentJobStatus, AssessmentPageProps, FairImprovementOpportunity } from '@/types/assessment';

const { mockRouterGet, mockRouterReload } = vi.hoisted(() => ({
    mockRouterGet: vi.fn(),
    mockRouterReload: vi.fn(),
}));

const { mockAxiosDelete, mockAxiosGet, mockAxiosPost } = vi.hoisted(() => ({
    mockAxiosDelete: vi.fn(),
    mockAxiosGet: vi.fn(),
    mockAxiosPost: vi.fn(),
}));

const { mockToast } = vi.hoisted(() => ({
    mockToast: {
        success: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
    },
}));

vi.mock('@inertiajs/react', () => ({
    Head: ({ title }: { title: string }) => <title>{title}</title>,
    Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
        <a href={href} {...props}>
            {children}
        </a>
    ),
    router: { get: mockRouterGet, reload: mockRouterReload },
}));

vi.mock('axios', () => ({
    default: {
        delete: mockAxiosDelete,
        get: mockAxiosGet,
        post: mockAxiosPost,
        isAxiosError: (error: unknown) => error instanceof Error && 'isAxiosError' in error,
    },
}));

vi.mock('sonner', () => ({
    toast: mockToast,
}));

vi.mock('@/layouts/app-layout', () => ({
    default: ({ children }: { children?: React.ReactNode }) => <div data-testid="app-layout">{children}</div>,
}));

import AssessmentPage from '@/pages/assessment';

function createAxiosError(status: number, data: Record<string, unknown> = {}) {
    return Object.assign(new Error(`Request failed with status code ${status}`), {
        isAxiosError: true,
        response: {
            status,
            data,
        },
    });
}

const completeOpportunity = {
    status: 'complete',
    message: 'No FAIR improvement gap was found.',
} as const;

function makeProps(overrides: Partial<AssessmentPageProps> = {}): AssessmentPageProps {
    return {
        fujiConfigured: true,
        fujiHealthy: true,
        fujiStatusMessage: null,
        fujiStatusCode: null,
        canRunAssessments: true,
        canAccessAssistance: true,
        showImprovementActorLabels: true,
        includeExternalResources: false,
        includeDraftReviewResources: false,
        filters: { doi: null, community_id: null },
        communityOptions: [],
        resourcesNeedingAttention: [
            {
                id: 1,
                doi: '10.5880/test.001',
                mainTitle: 'Lowest resource score',
                score: 11.25,
                assessedAt: '2026-05-04T09:00:00+00:00',
                hasPendingSuggestions: false,
                improvementOpportunity: completeOpportunity,
            },
        ],
        igsnsNeedingAttention: [
            {
                id: 2,
                doi: '10.5880/test.igsn.001',
                mainTitle: 'Lowest IGSN score',
                score: 18.5,
                assessedAt: '2026-05-04T10:00:00+00:00',
                hasPendingSuggestions: false,
                improvementOpportunity: completeOpportunity,
            },
        ],
        resourceAssessmentSummary: {
            total: 10,
            assessed: 6,
            failed: 1,
            serviceErrors: 0,
            skipped: 1,
            unassessed: 2,
        },
        igsnAssessmentSummary: {
            total: 4,
            assessed: 2,
            failed: 0,
            serviceErrors: 0,
            skipped: 1,
            unassessed: 1,
        },
        ...overrides,
    };
}

// Query updates are delivered one timer tick after the response.
const advance = (milliseconds: number) =>
    act(async () => {
        await vi.advanceTimersByTimeAsync(milliseconds);
    });
const waitForStart = () => advance(10);
const pollOnce = () => advance(3100);

describe('Assessment page', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        mockAxiosDelete.mockReset();
        mockAxiosGet.mockReset();
        mockAxiosPost.mockReset();
        mockRouterGet.mockReset();
        mockRouterReload.mockReset();
        mockToast.success.mockReset();
        mockToast.error.mockReset();
        mockToast.warning.mockReset();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('renders both assessment tables with DOI, main title, and score', () => {
        render(<AssessmentPage {...makeProps()} />);

        expect(screen.getByRole('heading', { name: 'Assessment' })).toBeInTheDocument();
        expect(screen.getAllByText('10.5880/test.001')).toHaveLength(2);
        expect(screen.getByText('Lowest resource score')).toBeInTheDocument();
        expect(screen.getByText('11.25%')).toBeInTheDocument();
        expect(screen.getAllByText('10.5880/test.igsn.001')).toHaveLength(2);
        expect(screen.getByText('Lowest IGSN score')).toBeInTheDocument();
        expect(screen.getByText('18.50%')).toBeInTheDocument();
    });

    it('always stacks the Resource card before the IGSN card', () => {
        render(<AssessmentPage {...makeProps()} />);

        const stack = screen.getByTestId('assessment-card-stack');
        const resourceHeading = screen.getByRole('heading', { name: 'Resources needing your attention' });
        const igsnHeading = screen.getByRole('heading', { name: 'IGSNs needing your attention' });

        expect(stack).toHaveClass('grid', 'gap-6');
        expect(stack.className).not.toMatch(/grid-cols-/);
        expect(resourceHeading.compareDocumentPosition(igsnHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it.each([
        [
            'no resources',
            {
                total: 0,
                assessed: 0,
                failed: 0,
                serviceErrors: 0,
                skipped: 0,
                unassessed: 0,
            },
            'No resources are available.',
        ],
        [
            'unassessed resources',
            {
                total: 5,
                assessed: 0,
                failed: 0,
                serviceErrors: 0,
                skipped: 0,
                unassessed: 5,
            },
            'No assessment results available yet. Run Check Resources to populate this list.',
        ],
        [
            'failed and skipped assessments',
            {
                total: 5,
                assessed: 0,
                failed: 1,
                serviceErrors: 0,
                skipped: 1,
                unassessed: 3,
            },
            'No completed resource assessments are available yet.',
        ],
        [
            'completed assessments',
            {
                total: 5,
                assessed: 1,
                failed: 0,
                serviceErrors: 0,
                skipped: 0,
                unassessed: 4,
            },
            'No resources currently require attention.',
        ],
    ])('shows the empty state for %s', (_scenario, summary, expectedMessage) => {
        render(
            <AssessmentPage
                {...makeProps({
                    resourcesNeedingAttention: [],
                    resourceAssessmentSummary: summary,
                })}
            />,
        );

        expect(screen.getByText(expectedMessage)).toBeInTheDocument();
    });

    it('renders N/A when an assessment entry has no DOI', () => {
        render(
            <AssessmentPage
                {...makeProps({
                    resourcesNeedingAttention: [
                        {
                            id: 1,
                            doi: null,
                            mainTitle: 'Untitled assessment target',
                            score: 9.5,
                            assessedAt: '2026-05-04T09:00:00+00:00',
                            hasPendingSuggestions: false,
                            improvementOpportunity: completeOpportunity,
                        },
                    ],
                })}
            />,
        );

        expect(screen.getAllByText('N/A')).toHaveLength(2);
    });

    it('keeps external landing pages excluded by default and reloads only the resource ranking when enabled', () => {
        render(<AssessmentPage {...makeProps()} />);

        const filter = screen.getByRole('switch', { name: 'Include resources with external landing pages' });

        expect(filter).not.toBeChecked();

        fireEvent.click(filter);

        expect(mockRouterGet).toHaveBeenCalledWith(
            '/assessment',
            { include_external_resources: true },
            {
                only: ['includeExternalResources', 'resourcesNeedingAttention'],
                preserveScroll: true,
                preserveState: true,
                replace: true,
            },
        );
    });

    it('keeps Draft and Review resources excluded by default and reloads only the resource ranking when enabled', () => {
        render(<AssessmentPage {...makeProps()} />);

        const filter = screen.getByRole('switch', { name: 'Include resources with Draft or Review status' });

        expect(filter).not.toBeChecked();

        fireEvent.click(filter);

        expect(mockRouterGet).toHaveBeenCalledWith(
            '/assessment',
            { include_draft_review_resources: true },
            {
                only: ['includeDraftReviewResources', 'resourcesNeedingAttention'],
                preserveScroll: true,
                preserveState: true,
                replace: true,
            },
        );
    });

    it('applies normalized DOI filters while preserving the external-resource setting', () => {
        render(
            <AssessmentPage
                {...makeProps({
                    includeExternalResources: true,
                    communityOptions: [{ id: 7, name: 'GFZ Data Services' }],
                })}
            />,
        );

        fireEvent.change(screen.getByLabelText('DOI'), { target: { value: 'https://doi.org/10.5880/FILTER.ONE' } });
        fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

        expect(mockRouterGet).toHaveBeenCalledWith(
            '/assessment',
            { doi: '10.5880/filter.one', include_external_resources: true },
            {
                only: [
                    'filters',
                    'resourcesNeedingAttention',
                    'igsnsNeedingAttention',
                    'resourceAssessmentSummary',
                    'igsnAssessmentSummary',
                    'communityOptions',
                    'resourceAssessmentRun',
                    'igsnAssessmentRun',
                ],
                preserveScroll: true,
                preserveState: true,
                replace: true,
            },
        );
    });

    it('shows filter-specific empty states when no assessment results match', () => {
        render(
            <AssessmentPage
                {...makeProps({
                    filters: { doi: '10.5880/missing', community_id: null },
                    resourcesNeedingAttention: [],
                    igsnsNeedingAttention: [],
                    resourceAssessmentSummary: { total: 0, assessed: 0, failed: 0, serviceErrors: 0, skipped: 0, unassessed: 0 },
                    igsnAssessmentSummary: { total: 0, assessed: 0, failed: 0, serviceErrors: 0, skipped: 0, unassessed: 0 },
                })}
            />,
        );

        expect(screen.getByText('No resources match the active DOI and Community filters.')).toBeInTheDocument();
        expect(screen.getByText('No IGSNs match the active DOI and Community filters.')).toBeInTheDocument();
    });

    it('retains status-aware empty states when a filtered assessment exists but failed', () => {
        render(
            <AssessmentPage
                {...makeProps({
                    filters: { doi: '10.5880/failed', community_id: null },
                    resourcesNeedingAttention: [],
                    resourceAssessmentSummary: { total: 1, assessed: 0, failed: 1, serviceErrors: 0, skipped: 0, unassessed: 0 },
                })}
            />,
        );

        expect(screen.getByText('No completed resource assessments are available yet.')).toBeInTheDocument();
        expect(screen.queryByText('No resources match the active DOI and Community filters.')).not.toBeInTheDocument();
    });

    it('removes the external-resource query parameter when returning to the default filter', () => {
        render(<AssessmentPage {...makeProps({ includeExternalResources: true })} />);

        const filter = screen.getByRole('switch', { name: 'Include resources with external landing pages' });

        expect(filter).toBeChecked();

        fireEvent.click(filter);

        expect(mockRouterGet).toHaveBeenCalledWith(
            '/assessment',
            {},
            {
                only: ['includeExternalResources', 'resourcesNeedingAttention'],
                preserveScroll: true,
                preserveState: true,
                replace: true,
            },
        );
    });

    it('uses fixed table layouts and truncates long titles without discarding the full value', () => {
        const longTitle = 'A very long resource title that must not push the FAIR opportunity and score columns outside their card';

        render(
            <AssessmentPage
                {...makeProps({
                    resourcesNeedingAttention: [
                        {
                            id: 1,
                            doi: '10.5880/test.long-title',
                            mainTitle: longTitle,
                            score: 9.5,
                            assessedAt: '2026-05-04T09:00:00+00:00',
                            hasPendingSuggestions: false,
                            improvementOpportunity: completeOpportunity,
                        },
                    ],
                })}
            />,
        );

        expect(screen.getAllByRole('table').every((table) => table.classList.contains('table-fixed'))).toBe(true);

        const title = screen.getByText(longTitle);
        expect(title).toHaveClass('truncate');
        expect(title).toHaveAttribute('title', longTitle);
    });

    it('links curator-action resources to the Data Editor and to matching pending Assistant suggestions', () => {
        const curatorOpportunity = {
            status: 'available',
            dimension: 'R',
            dimensionLabel: 'Reusability',
            missingPoints: 1,
            totalPoints: 6,
            potentialFairGain: 3.85,
            severity: 'low',
            requiresReassessment: false,
            suggestions: [{ key: 'license', actor: 'curator', text: 'Add a license.' }],
        } satisfies FairImprovementOpportunity;

        const props = makeProps({
            resourcesNeedingAttention: [
                {
                    ...makeProps().resourcesNeedingAttention[0],
                    hasPendingSuggestions: true,
                    improvementOpportunity: curatorOpportunity,
                },
                {
                    ...makeProps().resourcesNeedingAttention[0],
                    id: 3,
                    doi: '10.5880/test.003',
                    mainTitle: 'Curator action without pending suggestions',
                    hasPendingSuggestions: false,
                    improvementOpportunity: curatorOpportunity,
                },
            ],
            igsnsNeedingAttention: [
                {
                    ...makeProps().igsnsNeedingAttention[0],
                    hasPendingSuggestions: true,
                    improvementOpportunity: curatorOpportunity,
                },
            ],
        });
        const view = render(<AssessmentPage {...props} />);

        const editorLinks = screen.getAllByRole('link', { name: 'Open in Data Editor' });

        expect(editorLinks).toHaveLength(2);
        expect(editorLinks[0]).toHaveAttribute('href', '/editor?resourceId=1');
        expect(editorLinks[1]).toHaveAttribute('href', '/editor?resourceId=3');
        expect(screen.getByRole('link', { name: 'Check Assistant' })).toHaveAttribute('href', '/assistance?doi=10.5880%2Ftest.001');
        expect(screen.getAllByRole('link', { name: /Open in Data Editor|Check Assistant/ })).toHaveLength(3);

        view.rerender(<AssessmentPage {...props} canAccessAssistance={false} />);

        expect(screen.getAllByRole('link', { name: 'Open in Data Editor' })).toHaveLength(2);
        expect(screen.queryByRole('link', { name: 'Check Assistant' })).not.toBeInTheDocument();
    });

    it('does not offer Assistant navigation without pending suggestions or a curator action', () => {
        const administratorOpportunity = {
            status: 'available',
            dimension: 'A',
            dimensionLabel: 'Accessibility',
            missingPoints: 1,
            totalPoints: 7,
            potentialFairGain: 3.85,
            severity: 'low',
            requiresReassessment: false,
            suggestions: [{ key: 'server', actor: 'administrator', text: 'Change server configuration.' }],
        } satisfies FairImprovementOpportunity;

        render(
            <AssessmentPage
                {...makeProps({
                    resourcesNeedingAttention: [
                        {
                            ...makeProps().resourcesNeedingAttention[0],
                            hasPendingSuggestions: true,
                            improvementOpportunity: administratorOpportunity,
                        },
                    ],
                })}
            />,
        );

        expect(screen.queryByRole('link', { name: 'Open in Data Editor' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'Check Assistant' })).not.toBeInTheDocument();
    });

    it('renders a read-only curator view with a role-appropriate empty state', () => {
        render(
            <AssessmentPage
                {...makeProps({
                    canRunAssessments: false,
                    resourcesNeedingAttention: [],
                    resourceAssessmentSummary: {
                        total: 5,
                        assessed: 0,
                        failed: 0,
                        serviceErrors: 0,
                        skipped: 0,
                        unassessed: 5,
                    },
                })}
            />,
        );

        expect(screen.queryByRole('button', { name: 'Check all' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Check Resources' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Check IGSNs' })).not.toBeInTheDocument();
        expect(screen.getByText('No assessment results are available yet. Ask an Admin or Group Leader to run Check Resources.')).toBeInTheDocument();
        expect(screen.getByRole('switch', { name: 'Include resources with external landing pages' })).toBeInTheDocument();
        expect(screen.getByRole('switch', { name: 'Include resources with Draft or Review status' })).toBeInTheDocument();
    });

    it('starts a resource assessment and reloads the page after the polling job completes', async () => {
        mockAxiosPost.mockResolvedValueOnce({ data: { jobId: '11111111-1111-4111-8111-111111111111' } });
        mockAxiosGet.mockResolvedValueOnce({
            data: {
                status: 'completed',
                progress: 'Resources assessment completed.',
                assessedResources: 3,
            },
        });

        render(<AssessmentPage {...makeProps()} />);

        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        });

        expect(mockAxiosPost).toHaveBeenCalledWith('/assessment/check-resources');

        await waitForStart();
        await pollOnce();

        expect(mockAxiosGet).toHaveBeenCalledWith('/assessment/check/resource/11111111-1111-4111-8111-111111111111/status');

        expect(mockRouterReload).toHaveBeenCalledWith({
            only: [
                'resourcesNeedingAttention',
                'igsnsNeedingAttention',
                'resourceAssessmentSummary',
                'igsnAssessmentSummary',
                'communityOptions',
                'resourceAssessmentRun',
                'igsnAssessmentRun',
            ],
        });
        expect(mockToast.success).toHaveBeenCalledWith('Resources assessment completed.');
    });

    it('explains the disabled IGSN check and does not prompt users to start it', () => {
        render(
            <AssessmentPage
                {...makeProps({
                    igsnsNeedingAttention: [],
                    igsnAssessmentSummary: { total: 2, assessed: 0, failed: 0, serviceErrors: 0, skipped: 0, unassessed: 2 },
                })}
            />,
        );

        const button = screen.getByRole('button', { name: 'Check IGSNs' });
        expect(button).toBeDisabled();
        expect(button).toHaveAccessibleDescription('Manual IGSN checks are paused until an IGSN-specific FAIR metric is available.');
        expect(screen.getByText('No IGSN assessment results are available yet.')).toBeVisible();
        fireEvent.click(button);
        expect(mockAxiosPost).not.toHaveBeenCalled();
    });

    it('keeps polling while the assessment is still running and uses LoadingButton state', async () => {
        mockAxiosPost.mockResolvedValueOnce({ data: { jobId: '11111111-1111-4111-8111-111111111111' } });
        mockAxiosGet
            .mockResolvedValueOnce({
                data: {
                    status: 'running',
                    progress: 'Assessing resources 1 of 2...',
                },
            })
            .mockResolvedValueOnce({
                data: {
                    status: 'completed',
                    progress: 'Resources assessment completed.',
                    assessedResources: 2,
                },
            });

        render(<AssessmentPage {...makeProps()} />);

        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        });

        const loadingButtons = screen.getAllByRole('button', { name: 'Checking...' });

        expect(loadingButtons.length).toBeGreaterThanOrEqual(2);
        expect(loadingButtons.every((button) => button.getAttribute('aria-busy') === 'true')).toBe(true);

        await waitForStart();
        await pollOnce();

        expect(screen.getByText('Assessing resources 1 of 2...')).toBeInTheDocument();

        await pollOnce();

        expect(mockToast.success).toHaveBeenCalledWith('Resources assessment completed.');
    });

    it('keeps polling an existing IGSN run independently of the resource controls', async () => {
        mockAxiosGet
            .mockResolvedValueOnce({ data: { status: 'running' } })
            .mockResolvedValueOnce({ data: { status: 'completed', assessedResources: 2 } });

        render(
            <AssessmentPage
                {...makeProps({
                    igsnAssessmentRun: { jobId: '22222222-2222-4222-8222-222222222222', scope: 'igsn', status: 'queued', progress: 'IGSNs queued.' },
                })}
            />,
        );
        expect(screen.getByRole('button', { name: 'Check all' })).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Check IGSNs' })).toBeDisabled();

        await pollOnce();

        expect(screen.getByText('Assessing IGSNs...')).toBeInTheDocument();
        expect(screen.queryByText(/Assessment assessment/)).not.toBeInTheDocument();

        await pollOnce();

        expect(screen.getByText('IGSNs assessment completed.')).toBeInTheDocument();
        expect(mockToast.success).toHaveBeenCalledWith('IGSNs assessment completed.');
        expect(mockAxiosPost).not.toHaveBeenCalled();
    });

    it('uses a scope-aware paused fallback when a terminal polling response omits progress', async () => {
        mockAxiosGet.mockResolvedValueOnce({
            data: {
                status: 'paused',
                error: 'Resume the resource assessment after checking the worker.',
            },
        });

        render(
            <AssessmentPage
                {...makeProps({
                    resourceAssessmentRun: {
                        jobId: '11111111-1111-4111-8111-111111111111',
                        scope: 'resource',
                        status: 'running',
                        progress: 'Assessing resources...',
                    },
                })}
            />,
        );

        await pollOnce();

        expect(screen.getByText('Resources assessment paused.')).toBeInTheDocument();
        expect(screen.queryByText(/Assessment assessment/)).not.toBeInTheDocument();
        expect(mockToast.warning).toHaveBeenCalledWith('Resume the resource assessment after checking the worker.');
    });

    it('resumes polling a persistent run after the page is reopened', async () => {
        mockAxiosGet.mockResolvedValueOnce({
            data: {
                jobId: '11111111-1111-4111-8111-111111111111',
                scope: 'resource',
                status: 'completed',
                progress: 'Resources assessment completed.',
                assessedResources: 8,
                failedResources: 0,
            },
        });

        render(
            <AssessmentPage
                {...makeProps({
                    resourceAssessmentRun: {
                        jobId: '11111111-1111-4111-8111-111111111111',
                        scope: 'resource',
                        status: 'running',
                        progress: 'Assessing resources 7 of 10...',
                        totalResources: 10,
                        processedResources: 7,
                        assessedResources: 6,
                        failedResources: 1,
                        serviceErrorResources: 0,
                        skippedResources: 0,
                        pendingResources: 3,
                    },
                })}
            />,
        );

        expect(screen.getByText('Assessing resources 7 of 10...')).toBeInTheDocument();
        expect(screen.getByText('7/10 processed; 6 assessed, 1 failed, 0 service errors, 0 skipped, 3 pending.')).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: 'Checking...' }).every((button) => button.getAttribute('aria-busy') === 'true')).toBe(true);

        await pollOnce();

        expect(mockAxiosGet).toHaveBeenCalledWith('/assessment/check/resource/11111111-1111-4111-8111-111111111111/status');
        expect(mockToast.success).toHaveBeenCalledWith('Resources assessment completed.');
    });

    it('shows a paused run and resumes the same run through its explicit endpoint', async () => {
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                jobId: '11111111-1111-4111-8111-111111111111',
                scope: 'resource',
                status: 'queued',
                progress: 'Resources assessment is waiting to start.',
            },
        });

        render(
            <AssessmentPage
                {...makeProps({
                    resourceAssessmentRun: {
                        jobId: '11111111-1111-4111-8111-111111111111',
                        scope: 'resource',
                        status: 'paused',
                        progress: 'Resources assessment paused.',
                        error: 'Worker stopped.',
                        pendingResources: 3,
                    },
                })}
            />,
        );

        expect(screen.getByText('Resources assessment paused.')).toBeInTheDocument();
        expect(screen.getByText('Worker stopped.')).toBeInTheDocument();
        expect(mockAxiosGet).not.toHaveBeenCalled();

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Resume Resources' }));
        });

        expect(mockAxiosPost).toHaveBeenCalledWith('/assessment/check/resource/11111111-1111-4111-8111-111111111111/resume');
        expect(screen.getByText('Resources assessment is waiting to start.')).toBeInTheDocument();
    });

    it('cancels a persisted run and refreshes assessment data', async () => {
        mockAxiosDelete.mockResolvedValueOnce({
            data: {
                jobId: '11111111-1111-4111-8111-111111111111',
                scope: 'resource',
                status: 'cancelled',
                progress: 'Resources assessment cancelled.',
                pendingResources: 0,
            },
        });

        render(
            <AssessmentPage
                {...makeProps({
                    resourceAssessmentRun: {
                        jobId: '11111111-1111-4111-8111-111111111111',
                        scope: 'resource',
                        status: 'paused',
                        progress: 'Resources assessment paused.',
                        pendingResources: 3,
                    },
                })}
            />,
        );

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Cancel Resources' }));
        });

        expect(mockAxiosDelete).toHaveBeenCalledWith('/assessment/check/resource/11111111-1111-4111-8111-111111111111');
        expect(screen.getByText('Resources assessment cancelled.')).toBeInTheDocument();
        expect(mockRouterReload).toHaveBeenCalledWith({ only: expect.any(Array) });
        expect(mockToast.warning).toHaveBeenCalledWith('Resources assessment cancelled.');
    });

    it.each([
        ['resource', 'Resources'],
        ['igsn', 'IGSNs'],
    ] as const)('only blocks resource checks when cancelling a resource run (%s)', (scope, label) => {
        mockAxiosDelete.mockReturnValueOnce(new Promise(() => undefined));
        const run: AssessmentJobStatus = {
            jobId: '11111111-1111-4111-8111-111111111111',
            scope,
            status: 'paused',
            progress: `${label} assessment paused.`,
        };
        const runProps = scope === 'resource' ? { resourceAssessmentRun: run } : { igsnAssessmentRun: run };

        render(<AssessmentPage {...makeProps(runProps)} />);

        const checkButton = screen.getByRole('button', { name: scope === 'resource' ? 'Resume Resources' : 'Check IGSNs' });
        const cancelButton = screen.getByRole('button', { name: `Cancel ${label}` });
        const checkAllButton = screen.getByRole('button', { name: 'Check all' });
        expect(checkButton).toHaveProperty('disabled', scope === 'igsn');
        expect(checkAllButton).toBeEnabled();

        act(() => {
            fireEvent.click(cancelButton);
        });

        expect(cancelButton).toBeDisabled();
        expect(checkButton).toBeDisabled();
        expect(checkAllButton).toHaveProperty('disabled', scope === 'resource');

        fireEvent.click(checkButton);
        expect(mockAxiosPost).not.toHaveBeenCalled();
    });

    it('warns when a persistent run completes with failed resources', async () => {
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                jobId: '11111111-1111-4111-8111-111111111111',
                status: 'queued',
                progress: 'Resources assessment is waiting to start.',
            },
        });
        mockAxiosGet.mockResolvedValueOnce({
            data: {
                status: 'completed',
                progress: 'Resources assessment completed.',
                assessedResources: 8,
                failedResources: 2,
                serviceErrorResources: 0,
            },
        });

        render(<AssessmentPage {...makeProps()} />);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        });
        await waitForStart();
        await pollOnce();

        expect(mockToast.warning).toHaveBeenCalledWith('Resources assessment completed with 2 failed resources and 0 service errors.');
        expect(mockToast.success).not.toHaveBeenCalled();
    });

    it('retries service errors without starting a complete new run', async () => {
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                jobId: '11111111-1111-4111-8111-111111111111',
                scope: 'resource',
                status: 'queued',
                progress: 'Resources assessment is waiting to start.',
                serviceErrorResources: 0,
                pendingResources: 2,
            },
        });

        render(
            <AssessmentPage
                {...makeProps({
                    resourceAssessmentRun: {
                        jobId: '11111111-1111-4111-8111-111111111111',
                        scope: 'resource',
                        status: 'completed',
                        progress: 'Resources assessment completed.',
                        totalResources: 10,
                        processedResources: 10,
                        assessedResources: 8,
                        failedResources: 0,
                        serviceErrorResources: 2,
                        skippedResources: 0,
                        pendingResources: 0,
                    },
                })}
            />,
        );

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Retry service errors' }));
        });

        expect(mockAxiosPost).toHaveBeenCalledWith('/assessment/check/resource/11111111-1111-4111-8111-111111111111/retry-service-failures');
        expect(mockToast.success).toHaveBeenCalledWith('Resources service errors queued for retry.');
    });

    it('stops polling when the page unmounts', async () => {
        mockAxiosPost.mockResolvedValueOnce({ data: { jobId: '11111111-1111-4111-8111-111111111111' } });
        mockAxiosGet.mockResolvedValue({ data: { status: 'running' } });

        const view = render(<AssessmentPage {...makeProps()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        await waitForStart();
        await pollOnce();
        expect(mockAxiosGet).toHaveBeenCalledTimes(1);

        view.unmount();
        await advance(9000);

        expect(mockAxiosGet).toHaveBeenCalledTimes(1);
    });

    it('stops polling after a terminal status and after a failed request', async () => {
        const run: AssessmentJobStatus = {
            jobId: '11111111-1111-4111-8111-111111111111',
            scope: 'resource',
            status: 'running',
            progress: 'Assessing resources...',
        };
        mockAxiosGet.mockImplementation((url: string) =>
            url.includes('/igsn/') ? Promise.reject(new Error('Network down')) : Promise.resolve({ data: { ...run, status: 'completed' } }),
        );

        render(
            <AssessmentPage
                {...makeProps({ resourceAssessmentRun: run, igsnAssessmentRun: { ...run, scope: 'igsn', progress: 'Assessing IGSNs...' } })}
            />,
        );
        await pollOnce();
        expect(mockToast.success).toHaveBeenCalledExactlyOnceWith('Resources assessment completed.');
        expect(mockToast.error).toHaveBeenCalledExactlyOnceWith('Failed to check IGSNs assessment status.');
        expect(screen.queryByText('Assessing IGSNs...')).not.toBeInTheDocument();

        await advance(9000);
        expect(mockAxiosGet).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['warning', 'completed', { failedResources: 1 }, 'Resources assessment completed with 1 failed resources and 0 service errors.'],
        ['warning', 'completed', { serviceErrorResources: 2 }, 'Resources assessment completed with 0 failed resources and 2 service errors.'],
        ['warning', 'paused', {}, 'Resources assessment paused.'],
        ['warning', 'cancelled', {}, 'Resources assessment cancelled.'],
        ['error', 'failed', {}, 'Resources assessment failed.'],
    ] as const)('shows a %s when a run ends as %s with %j', async (type, status, counts, message) => {
        mockAxiosGet.mockResolvedValue({ data: { status, ...counts } });

        render(
            <AssessmentPage
                {...makeProps({
                    resourceAssessmentRun: {
                        jobId: '11111111-1111-4111-8111-111111111111',
                        scope: 'resource',
                        status: 'running',
                        progress: 'Assessing resources...',
                    },
                })}
            />,
        );
        await pollOnce();

        expect(mockToast[type]).toHaveBeenCalledExactlyOnceWith(message);
        expect(mockRouterReload).toHaveBeenCalledOnce();
        await advance(9000);
        expect(mockAxiosGet).toHaveBeenCalledOnce();
    });

    it('keeps following a run when cancelling it fails', async () => {
        mockAxiosDelete.mockRejectedValueOnce(new Error('Network down'));
        mockAxiosGet.mockResolvedValue({ data: { status: 'running', progress: 'Assessing resources 2 of 3...' } });

        render(
            <AssessmentPage
                {...makeProps({
                    resourceAssessmentRun: {
                        jobId: '11111111-1111-4111-8111-111111111111',
                        scope: 'resource',
                        status: 'running',
                        progress: 'Assessing resources 1 of 3...',
                    },
                })}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Cancel Resources' }));
        await waitForStart();
        expect(mockToast.error).toHaveBeenCalledWith('Failed to cancel Resources assessment.');

        await pollOnce();
        expect(screen.getByText('Assessing resources 2 of 3...')).toBeInTheDocument();
    });

    it('follows a run that a reload reveals', async () => {
        mockAxiosGet.mockResolvedValue({ data: { status: 'completed' } });
        const { rerender } = render(<AssessmentPage {...makeProps()} />);

        rerender(
            <AssessmentPage
                {...makeProps({
                    resourceAssessmentRun: {
                        jobId: '33333333-3333-4333-8333-333333333333',
                        scope: 'resource',
                        status: 'running',
                        progress: 'Assessing resources 1 of 3...',
                    },
                })}
            />,
        );
        expect(screen.getByText('Assessing resources 1 of 3...')).toBeInTheDocument();

        await pollOnce();
        expect(mockAxiosGet).toHaveBeenCalledExactlyOnceWith('/assessment/check/resource/33333333-3333-4333-8333-333333333333/status');
        expect(mockToast.success).toHaveBeenCalledWith('Resources assessment completed.');
    });

    it('shows the backend failure message when polling returns a failed status', async () => {
        mockAxiosPost.mockResolvedValueOnce({ data: { jobId: '11111111-1111-4111-8111-111111111111' } });
        mockAxiosGet.mockResolvedValueOnce({
            data: {
                status: 'failed',
                progress: 'Resources assessment failed.',
                error: 'F-UJI is not configured.',
            },
        });

        render(<AssessmentPage {...makeProps()} />);

        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        });

        await waitForStart();
        await pollOnce();

        expect(mockToast.error).toHaveBeenCalledWith('FAIR assessment service is not configured.');
        expect(mockRouterReload).toHaveBeenCalledWith({
            only: [
                'resourcesNeedingAttention',
                'igsnsNeedingAttention',
                'resourceAssessmentSummary',
                'igsnAssessmentSummary',
                'communityOptions',
                'resourceAssessmentRun',
                'igsnAssessmentRun',
            ],
        });
    });

    it('stops polling cleanly and shows the backend message when the job is no longer found', async () => {
        mockAxiosPost.mockResolvedValueOnce({ data: { jobId: '11111111-1111-4111-8111-111111111111' } });
        mockAxiosGet.mockRejectedValueOnce(
            createAxiosError(404, {
                status: 'unknown',
                progress: 'Job not found.',
            }),
        );

        render(<AssessmentPage {...makeProps()} />);

        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        });

        await waitForStart();
        await pollOnce();

        expect(mockAxiosGet).toHaveBeenCalledWith('/assessment/check/resource/11111111-1111-4111-8111-111111111111/status');
        expect(mockToast.warning).toHaveBeenCalledWith('Job not found.');
        expect(mockToast.error).not.toHaveBeenCalled();
        expect(mockRouterReload).not.toHaveBeenCalled();
    });

    it('uses the server error payload for non-404 polling failures', async () => {
        mockAxiosPost.mockResolvedValueOnce({ data: { jobId: '11111111-1111-4111-8111-111111111111' } });
        mockAxiosGet.mockRejectedValueOnce(
            createAxiosError(500, {
                error: 'Status service unavailable.',
            }),
        );

        render(<AssessmentPage {...makeProps()} />);

        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        });

        await waitForStart();
        await pollOnce();

        expect(mockToast.error).toHaveBeenCalledWith('Status service unavailable.');
    });

    it('falls back to the generic polling error toast for unexpected errors', async () => {
        mockAxiosPost.mockResolvedValueOnce({ data: { jobId: '11111111-1111-4111-8111-111111111111' } });
        mockAxiosGet.mockRejectedValueOnce(new Error('Network down'));

        render(<AssessmentPage {...makeProps()} />);

        act(() => {
            fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        });

        await waitForStart();
        await pollOnce();

        expect(mockToast.error).toHaveBeenCalledWith('Failed to check Resources assessment status.');
    });

    it.each([
        [409, { error: 'Resource assessment is already running.' }, 'warning', 'Resource assessment is already running.'],
        [503, { error: 'F-UJI is not configured.' }, 'error', 'FAIR assessment service is not configured.'],
    ])('handles resource check start error status %i', async (status, data, toastMethod, expectedMessage) => {
        mockAxiosPost.mockRejectedValueOnce(createAxiosError(status, data));

        render(<AssessmentPage {...makeProps()} />);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        });

        expect(mockToast[toastMethod as 'warning' | 'error']).toHaveBeenCalledWith(expectedMessage);
    });

    it('falls back to the generic resource start error toast', async () => {
        mockAxiosPost.mockRejectedValueOnce(new Error('Connection refused'));

        render(<AssessmentPage {...makeProps()} />);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        });

        expect(mockToast.error).toHaveBeenCalledWith('Failed to start Resources assessment.');
    });

    it('uses the standardized unavailable message when a resource start 503 has no error payload', async () => {
        mockAxiosPost.mockRejectedValueOnce(createAxiosError(503, {}));

        render(<AssessmentPage {...makeProps()} />);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        });

        expect(mockToast.error).toHaveBeenCalledWith('The FAIR assessment service is currently unavailable. Please try again shortly.');
    });

    it('starts and polls only the resource run when Check all is clicked', async () => {
        mockAxiosPost.mockResolvedValueOnce({
            data: {
                resourceJobId: '11111111-1111-4111-8111-111111111111',
            },
        });
        mockAxiosGet.mockResolvedValueOnce({
            data: {
                status: 'completed',
                progress: 'Resources assessment completed.',
                assessedResources: 3,
            },
        });

        render(
            <AssessmentPage
                {...makeProps({
                    igsnAssessmentRun: {
                        jobId: '22222222-2222-4222-8222-222222222222',
                        scope: 'igsn',
                        status: 'completed',
                        progress: 'Previous IGSN run completed.',
                        serviceErrorResources: 2,
                    },
                })}
            />,
        );

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Check all' }));
        });

        expect(mockAxiosPost).toHaveBeenCalledWith('/assessment/check-all');
        expect(mockAxiosPost).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Previous IGSN run completed.')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Retry service errors' })).not.toBeInTheDocument();

        await waitForStart();
        await pollOnce();

        expect(mockAxiosGet).toHaveBeenCalledExactlyOnceWith('/assessment/check/resource/11111111-1111-4111-8111-111111111111/status');
        expect(mockToast.warning).not.toHaveBeenCalled();
        expect(mockToast.success).toHaveBeenCalledWith('Resources assessment completed.');
    });

    it.each([
        [409, {}, 'warning', 'Resources assessment is already running.'],
        [503, { error: 'F-UJI is not configured.' }, 'error', 'FAIR assessment service is not configured.'],
    ])('handles check-all start error status %i', async (status, data, toastMethod, expectedMessage) => {
        mockAxiosPost.mockRejectedValueOnce(createAxiosError(status, data));

        render(<AssessmentPage {...makeProps()} />);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Check all' }));
        });

        expect(mockToast[toastMethod as 'warning' | 'error']).toHaveBeenCalledWith(expectedMessage);
    });

    it('falls back to the generic check-all error toast', async () => {
        mockAxiosPost.mockRejectedValueOnce(new Error('Connection refused'));

        render(<AssessmentPage {...makeProps()} />);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Check all' }));
        });

        expect(mockToast.error).toHaveBeenCalledWith('Failed to start Resources assessment.');
    });

    it('uses the standardized unavailable message when a check-all 503 has no error payload', async () => {
        mockAxiosPost.mockRejectedValueOnce(createAxiosError(503, {}));

        render(<AssessmentPage {...makeProps()} />);

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Check all' }));
        });

        expect(mockToast.error).toHaveBeenCalledWith('The FAIR assessment service is currently unavailable. Please try again shortly.');
    });

    it('disables all check buttons without exposing the assessment provider when the service is not configured', () => {
        render(<AssessmentPage {...makeProps({ fujiConfigured: false, fujiHealthy: false, fujiStatusMessage: 'F-UJI is not configured.' })} />);

        expect(screen.getByRole('button', { name: 'Check all' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Check Resources' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Check IGSNs' })).toBeDisabled();
        expect(screen.getByText('The FAIR assessment service is not configured for this environment.')).toBeInTheDocument();
        expect(document.body).not.toHaveTextContent('F-UJI');
    });

    it('keeps resource checks enabled and shows a provider-neutral health message when the service is unhealthy', () => {
        render(
            <AssessmentPage {...makeProps({ fujiHealthy: false, fujiStatusMessage: 'F-UJI is currently unavailable. Please try again shortly.' })} />,
        );

        expect(screen.getByRole('button', { name: 'Check all' })).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Check Resources' })).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Check IGSNs' })).toBeDisabled();
        expect(screen.getByText('FAIR assessment service is currently unavailable. Please try again shortly.')).toBeInTheDocument();
        expect(document.body).not.toHaveTextContent('F-UJI');
    });

    it('still allows starting a check when the service is unhealthy and sanitizes the server-side 503 response', async () => {
        mockAxiosPost.mockRejectedValueOnce(
            createAxiosError(503, {
                error: 'F-UJI is currently unavailable. Please try again shortly.',
            }),
        );

        render(
            <AssessmentPage
                {...makeProps({
                    fujiHealthy: false,
                    fujiStatusMessage: 'F-UJI is currently unavailable. Please try again shortly.',
                })}
            />,
        );

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Check Resources' }));
        });

        expect(mockAxiosPost).toHaveBeenCalledWith('/assessment/check-resources');
        expect(mockToast.error).toHaveBeenCalledWith('FAIR assessment service is currently unavailable. Please try again shortly.');
    });
});

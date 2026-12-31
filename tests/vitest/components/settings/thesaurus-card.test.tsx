import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithQueryClient as render } from '@tests/vitest/helpers/render-with-query-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ThesaurusData } from '@/components/settings/thesaurus-card';
import { ThesaurusCard } from '@/components/settings/thesaurus-card';
import { queryKeys } from '@/lib/query-keys';

const { mockRouterReload } = vi.hoisted(() => ({
    mockRouterReload: vi.fn(),
}));

// Mock Inertia's usePage hook
vi.mock('@inertiajs/react', () => ({
    router: { reload: mockRouterReload },
    usePage: () => ({
        props: {
            auth: {
                user: {
                    id: 1,
                    name: 'Admin User',
                    role: 'admin',
                },
            },
        },
    }),
}));

const mockThesauri: ThesaurusData[] = [
    {
        type: 'science_keywords',
        displayName: 'Science Keywords',
        isActive: true,
        isElmoActive: true,
        exists: true,
        conceptCount: 2500,
        lastUpdated: '2024-01-15T10:30:00Z',
    },
    {
        type: 'platforms',
        displayName: 'Platforms',
        isActive: true,
        isElmoActive: false,
        exists: true,
        conceptCount: 800,
        lastUpdated: '2024-01-10T08:00:00Z',
    },
    {
        type: 'instruments',
        displayName: 'Instruments',
        isActive: false,
        isElmoActive: true,
        exists: false,
        conceptCount: 0,
        lastUpdated: null,
    },
];

const mslLaboratoriesThesaurus: ThesaurusData = {
    type: 'msl_laboratories',
    displayName: 'MSL Laboratories',
    isActive: true,
    isElmoActive: true,
    version: '1.1',
    supportsVersioning: true,
    exists: true,
    conceptCount: 119,
    lastUpdated: '2026-07-21T12:00:00Z',
};

describe('ThesaurusCard', () => {
    const mockOnActiveChange = vi.fn();
    const mockOnElmoActiveChange = vi.fn();

    beforeEach(() => {
        // Mock fetch for API calls
        global.fetch = vi.fn().mockImplementation(async () => Response.json({}));
        // Mock document.cookie for CSRF token
        Object.defineProperty(document, 'cookie', {
            writable: true,
            value: 'XSRF-TOKEN=test-token',
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('Rendering', () => {
        it('renders all thesaurus entries', () => {
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            expect(screen.getByText('Science Keywords')).toBeInTheDocument();
            expect(screen.getByText('Platforms')).toBeInTheDocument();
            expect(screen.getByText('Instruments')).toBeInTheDocument();
        });

        it('displays concept count for existing thesauri', () => {
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            // There should be 2 thesauri with concept counts (Science Keywords and Platforms)
            const conceptElements = screen.getAllByText(/concepts/);
            expect(conceptElements).toHaveLength(2);
        });

        it('uses laboratory terminology and an automatically managed version for MSL Laboratories', () => {
            render(
                <ThesaurusCard
                    thesauri={[mslLaboratoriesThesaurus]}
                    onActiveChange={mockOnActiveChange}
                    onElmoActiveChange={mockOnElmoActiveChange}
                />,
            );

            expect(screen.getByText('119 laboratories')).toBeInTheDocument();
            expect(screen.getByText('v1.1')).toBeInTheDocument();
            expect(screen.queryByText(/119 concepts/)).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /change version/i })).not.toBeInTheDocument();
        });

        it('shows "Not yet downloaded" badge for non-existing thesauri', () => {
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            expect(screen.getByText('Not yet downloaded')).toBeInTheDocument();
        });

        it.each([
            { editor: 'ERNIE', active: { isActive: true } },
            { editor: 'ELMO', active: { isElmoActive: true } },
            { editor: 'ELMO-MSL', active: { isElmoMslActive: true } },
        ])('explains how to download a thesaurus that is active for $editor but has no data', ({ active }) => {
            const inactive = { ...mockThesauri[2], isActive: false, isElmoActive: false, isElmoMslActive: false };
            const hint = 'This vocabulary is active but has no data. To download it, use Check for Updates and then Update Now.';
            const card = (thesaurus: ThesaurusData) => (
                <ThesaurusCard thesauri={[thesaurus]} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />
            );
            const { rerender } = render(card({ ...inactive, ...active }));
            expect(screen.getByText(hint)).toBeInTheDocument();

            rerender(card(inactive));
            expect(screen.queryByText(hint)).not.toBeInTheDocument();

            rerender(card({ ...inactive, ...active, exists: true }));
            expect(screen.queryByText(hint)).not.toBeInTheDocument();
        });

        it('renders ERNIE and ELMO checkboxes for each thesaurus', () => {
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            // Should have 3 ERNIE labels and 3 ELMO labels (one per thesaurus)
            expect(screen.getAllByText('ERNIE')).toHaveLength(3);
            expect(screen.getAllByText('ELMO')).toHaveLength(3);
        });

        it('gives every row toggle a vocabulary-specific accessible name', () => {
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            expect(screen.getByRole('checkbox', { name: 'Science Keywords: ERNIE active' })).toBeInTheDocument();
            expect(screen.getByRole('checkbox', { name: 'Science Keywords: ELMO active' })).toBeInTheDocument();
            expect(screen.getByRole('checkbox', { name: 'Platforms: ERNIE active' })).toBeInTheDocument();
        });

        it('renders 12 checkboxes (3 select-all + 3 per thesaurus)', () => {
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            // 3 select-all checkboxes + 9 individual checkboxes
            expect(screen.getAllByRole('checkbox')).toHaveLength(12);
        });

        it('has correct test ids for each thesaurus row', () => {
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            expect(screen.getByTestId('thesaurus-row-science_keywords')).toBeInTheDocument();
            expect(screen.getByTestId('thesaurus-row-platforms')).toBeInTheDocument();
            expect(screen.getByTestId('thesaurus-row-instruments')).toBeInTheDocument();
        });
    });

    describe('Interactions', () => {
        it('calls onActiveChange when ERNIE checkbox is toggled', async () => {
            const user = userEvent.setup();
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            // Find and click the first individual ERNIE checkbox (Science Keywords)
            // Index 0 = select-all ERNIE, 1 = select-all ELMO, 2 = first thesaurus ERNIE
            await user.click(screen.getByRole('checkbox', { name: 'Science Keywords: ERNIE active' })); // Third checkbox is ERNIE for science_keywords

            expect(mockOnActiveChange).toHaveBeenCalledWith('science_keywords', false);
        });

        it('calls onElmoActiveChange when ELMO checkbox is toggled', async () => {
            const user = userEvent.setup();
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            // Find and click the ELMO checkbox for science_keywords
            // Index 0 = select-all ERNIE, 1 = select-all ELMO, 2 = first ERNIE, 3 = first ELMO
            await user.click(screen.getByRole('checkbox', { name: 'Science Keywords: ELMO active' })); // Fourth checkbox is ELMO for science_keywords

            expect(mockOnElmoActiveChange).toHaveBeenCalledWith('science_keywords', false);
        });

        it('renders check for updates button for each thesaurus', () => {
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            const checkButtons = screen.getAllByRole('button', { name: /check for updates/i });
            expect(checkButtons).toHaveLength(3);
        });
    });

    describe('Select All', () => {
        it('renders select-all checkboxes with correct aria labels', () => {
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            expect(screen.getByLabelText('Select all ERNIE active for Thesauri')).toBeInTheDocument();
            expect(screen.getByLabelText('Select all ELMO active for Thesauri')).toBeInTheDocument();
        });

        it('calls onActiveChange for all thesauri when select-all ERNIE is clicked', async () => {
            const user = userEvent.setup();
            // All inactive so clicking select-all should activate all
            const allInactiveThesauri = mockThesauri.map((t) => ({ ...t, isActive: false }));

            render(<ThesaurusCard thesauri={allInactiveThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            await user.click(screen.getByLabelText('Select all ERNIE active for Thesauri'));

            expect(mockOnActiveChange).toHaveBeenCalledTimes(3);
            expect(mockOnActiveChange).toHaveBeenCalledWith('science_keywords', true);
            expect(mockOnActiveChange).toHaveBeenCalledWith('platforms', true);
            expect(mockOnActiveChange).toHaveBeenCalledWith('instruments', true);
        });

        it('calls onElmoActiveChange for all thesauri when select-all ELMO is clicked', async () => {
            const user = userEvent.setup();
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            await user.click(screen.getByLabelText('Select all ELMO active for Thesauri'));

            // All thesauri have isElmoActive: false, so clicking should select all (true)
            expect(mockOnElmoActiveChange).toHaveBeenCalledTimes(3);
            expect(mockOnElmoActiveChange).toHaveBeenCalledWith('science_keywords', true);
            expect(mockOnElmoActiveChange).toHaveBeenCalledWith('platforms', true);
            expect(mockOnElmoActiveChange).toHaveBeenCalledWith('instruments', true);
        });

        it('shows indeterminate state when some thesauri are active', () => {
            const mixedThesauri = [
                { ...mockThesauri[0], isActive: true },
                { ...mockThesauri[1], isActive: false },
                { ...mockThesauri[2], isActive: true },
            ];

            render(<ThesaurusCard thesauri={mixedThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            const selectAllErnie = screen.getByLabelText('Select all ERNIE active for Thesauri');
            expect(selectAllErnie).toHaveAttribute('data-indeterminate', 'true');
        });

        it('shows checked state when all thesauri ERNIE are active', () => {
            const allActiveThesauri = mockThesauri.map((t) => ({ ...t, isActive: true }));

            render(<ThesaurusCard thesauri={allActiveThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            const selectAllErnie = screen.getByLabelText('Select all ERNIE active for Thesauri');
            expect(selectAllErnie).not.toHaveAttribute('data-indeterminate', 'true');
        });

        it('shows indeterminate for ELMO when some thesauri have ELMO active', () => {
            const mixedElmoThesauri = [
                { ...mockThesauri[0], isElmoActive: true },
                { ...mockThesauri[1], isElmoActive: false },
                { ...mockThesauri[2], isElmoActive: true },
            ];

            render(<ThesaurusCard thesauri={mixedElmoThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            const selectAllElmo = screen.getByLabelText('Select all ELMO active for Thesauri');
            expect(selectAllElmo).toHaveAttribute('data-indeterminate', 'true');
        });

        it('does not render select-all row when thesauri array is empty', () => {
            render(<ThesaurusCard thesauri={[]} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            expect(screen.queryByLabelText('Select all ERNIE active for Thesauri')).not.toBeInTheDocument();
            expect(screen.queryByLabelText('Select all ELMO active for Thesauri')).not.toBeInTheDocument();
        });

        it('calls onBulkActiveChange instead of per-item onActiveChange when provided', async () => {
            const user = userEvent.setup();
            const mockBulkActiveChange = vi.fn();
            const allInactiveThesauri = mockThesauri.map((t) => ({ ...t, isActive: false }));

            render(
                <ThesaurusCard
                    thesauri={allInactiveThesauri}
                    onActiveChange={mockOnActiveChange}
                    onElmoActiveChange={mockOnElmoActiveChange}
                    onBulkActiveChange={mockBulkActiveChange}
                />,
            );

            await user.click(screen.getByLabelText('Select all ERNIE active for Thesauri'));

            expect(mockBulkActiveChange).toHaveBeenCalledTimes(1);
            expect(mockBulkActiveChange).toHaveBeenCalledWith(true);
            expect(mockOnActiveChange).not.toHaveBeenCalled();
        });

        it('calls onBulkElmoActiveChange instead of per-item onElmoActiveChange when provided', async () => {
            const user = userEvent.setup();
            const mockBulkElmoActiveChange = vi.fn();

            render(
                <ThesaurusCard
                    thesauri={mockThesauri}
                    onActiveChange={mockOnActiveChange}
                    onElmoActiveChange={mockOnElmoActiveChange}
                    onBulkElmoActiveChange={mockBulkElmoActiveChange}
                />,
            );

            await user.click(screen.getByLabelText('Select all ELMO active for Thesauri'));

            expect(mockBulkElmoActiveChange).toHaveBeenCalledTimes(1);
            expect(mockBulkElmoActiveChange).toHaveBeenCalledWith(true);
            expect(mockOnElmoActiveChange).not.toHaveBeenCalled();
        });

        it('falls back to per-item onActiveChange when onBulkActiveChange is not provided', async () => {
            const user = userEvent.setup();
            const allInactiveThesauri = mockThesauri.map((t) => ({ ...t, isActive: false }));

            render(<ThesaurusCard thesauri={allInactiveThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            await user.click(screen.getByLabelText('Select all ERNIE active for Thesauri'));

            expect(mockOnActiveChange).toHaveBeenCalledTimes(3);
        });
    });

    describe('Update check flow', () => {
        it('invalidates the editor laboratory cache when an MSL update completes', async () => {
            const user = userEvent.setup();
            const response = (body: unknown) => Response.json(body);

            global.fetch = vi
                .fn()
                .mockResolvedValueOnce(
                    response({
                        localCount: 119,
                        remoteCount: 120,
                        updateAvailable: true,
                        lastUpdated: '2026-07-21T12:00:00Z',
                        localVersion: '1.1',
                        remoteVersion: '1.2',
                        reason: 'new_version',
                    }),
                )
                .mockResolvedValueOnce(response({ jobId: 'msl-update-job' }))
                .mockResolvedValueOnce(
                    response({
                        status: 'completed',
                        thesaurusType: 'msl_laboratories',
                        progress: 'MSL laboratories updated',
                        exists: true,
                        conceptCount: 117,
                        version: '1.2',
                        sourceSha: 'new-source-sha',
                        lastUpdated: null,
                    }),
                );

            const onExistsChange = vi.fn();
            const { client } = render(
                <ThesaurusCard
                    thesauri={[mslLaboratoriesThesaurus]}
                    onActiveChange={mockOnActiveChange}
                    onElmoActiveChange={mockOnElmoActiveChange}
                    onExistsChange={onExistsChange}
                />,
            );
            const invalidateQueries = vi.spyOn(client, 'invalidateQueries');

            await user.click(screen.getByRole('button', { name: /check for updates/i }));
            await user.click(await screen.findByRole('button', { name: /update now/i }));

            await waitFor(() => {
                expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.msl.laboratories() });
            });
            expect(screen.getByText('117 laboratories')).toBeInTheDocument();
            expect(onExistsChange).toHaveBeenCalledExactlyOnceWith('msl_laboratories', true);
            expect(screen.getByText('v1.2')).toBeInTheDocument();
            expect(screen.getByTitle('new-source-sha')).toBeInTheDocument();
            expect(screen.getByText('Never')).toBeInTheDocument();
        });

        it('shows loading state when checking for updates', async () => {
            const user = userEvent.setup();

            // Mock a slow response
            global.fetch = vi.fn().mockImplementation(
                () =>
                    new Promise((resolve) =>
                        setTimeout(
                            () =>
                                resolve(
                                    Response.json({
                                        localCount: 2500,
                                        remoteCount: 2550,
                                        updateAvailable: true,
                                        lastUpdated: '2024-01-15T10:30:00Z',
                                    }),
                                ),
                            100,
                        ),
                    ),
            );

            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            const checkButtons = screen.getAllByRole('button', { name: /check for updates/i });
            await user.click(checkButtons[0]);

            // Should show loading state
            expect(screen.getByText('Checking...')).toBeInTheDocument();
        });

        it('shows error message on check failure', async () => {
            const user = userEvent.setup();

            global.fetch = vi.fn().mockImplementation(async () => Response.json({ error: 'Connection failed' }, { status: 500 }));

            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            const checkButtons = screen.getAllByRole('button', { name: /check for updates/i });
            await user.click(checkButtons[0]);

            expect((await screen.findByRole('alert')).textContent).toBe('Connection failed');
        });

        it.each([
            ['an HTML error page', '<html><title>Proxy failure</title></html>'],
            ['an empty body', ''],
            ['a missing error field', '{}'],
            ['a null payload', 'null'],
            ['a blank error message', '{"error":"  "}'],
            ['a non-string error message', '{"error":503}'],
        ])('shows a status-based fallback for %s', async (_label, body) => {
            const user = userEvent.setup();
            vi.mocked(fetch).mockResolvedValueOnce(new Response(body, { status: 502 }));
            render(<ThesaurusCard thesauri={[mockThesauri[0]]} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            await user.click(screen.getByRole('button', { name: /check for updates/i }));

            expect((await screen.findByRole('alert')).textContent).toBe('Could not check for updates (HTTP 502). Please try again later.');
        });

        it('shows a retry message when the browser cannot reach ERNIE', async () => {
            const user = userEvent.setup();
            vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
            render(<ThesaurusCard thesauri={[mockThesauri[0]]} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            await user.click(screen.getByRole('button', { name: /check for updates/i }));

            expect((await screen.findByRole('alert')).textContent).toBe('Could not check for updates. Please try again later.');
        });

        it('shows the GEMET outage message once and offers the update after a successful retry', async () => {
            const user = userEvent.setup();
            const gemetThesauri: ThesaurusData[] = [
                {
                    type: 'gemet',
                    displayName: 'GEMET',
                    isActive: true,
                    isElmoActive: false,
                    exists: true,
                    conceptCount: 4,
                    lastUpdated: '2026-04-16T00:00:00Z',
                },
            ];

            const outageMessage = 'GEMET update status is temporarily unavailable (HTTP 503). Please try again later.';
            vi.mocked(fetch)
                .mockResolvedValueOnce(Response.json({ error: outageMessage }, { status: 503 }))
                .mockResolvedValueOnce(
                    Response.json({
                        localCount: 4,
                        remoteCount: 5669,
                        updateAvailable: true,
                        lastUpdated: '2026-04-16T00:00:00Z',
                    }),
                );

            render(<ThesaurusCard thesauri={gemetThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            const checkButton = screen.getByRole('button', { name: /check for updates/i });
            await user.click(checkButton);

            expect((await screen.findByRole('alert')).textContent).toBe(outageMessage);
            expect(screen.queryByRole('button', { name: /update now/i })).not.toBeInTheDocument();
            expect(screen.getByText('4 concepts')).toBeInTheDocument();
            expect(checkButton).toBeEnabled();

            await user.click(checkButton);
            const updateMessage = await screen.findByText(/GEMET contains/);
            expect(screen.queryByRole('alert')).not.toBeInTheDocument();
            expect(screen.getByRole('button', { name: /update now/i })).toBeEnabled();
            expect(updateMessage).toHaveTextContent(`GEMET contains ${(5669).toLocaleString()} concepts`);
            expect(updateMessage.textContent).not.toContain('NASA/GCMD');
            expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(['/thesauri/gemet/check', '/thesauri/gemet/check']);
        });

        it('marks a vocabulary file with wrong IDs and explains the update although the counts match', async () => {
            const user = userEvent.setup();
            const gemet: ThesaurusData = {
                type: 'gemet',
                displayName: 'GEMET Thesaurus',
                isActive: true,
                isElmoActive: false,
                exists: true,
                conceptCount: 5669,
                lastUpdated: '2026-05-13T00:00:00Z',
                hasInvalidIds: true,
            };
            vi.mocked(fetch).mockResolvedValueOnce(
                Response.json({
                    localCount: 5669,
                    remoteCount: 5669,
                    updateAvailable: true,
                    lastUpdated: '2026-05-13T00:00:00Z',
                    reason: 'invalid_concept_ids',
                }),
            );

            const { rerender } = render(
                <ThesaurusCard thesauri={[gemet]} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />,
            );
            expect(screen.getByText('Wrong concept IDs')).toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /check for updates/i }));

            expect(
                await screen.findByText('The local file of GEMET Thesaurus contains wrong concept IDs. Would you like to update the thesaurus?'),
            ).toBeInTheDocument();
            expect(screen.queryByText(/but GEMET Thesaurus contains/)).not.toBeInTheDocument();
            expect(screen.getByRole('button', { name: /update now/i })).toBeEnabled();

            rerender(
                <ThesaurusCard
                    thesauri={[{ ...gemet, hasInvalidIds: false }]}
                    onActiveChange={mockOnActiveChange}
                    onElmoActiveChange={mockOnElmoActiveChange}
                />,
            );
            expect(screen.queryByText('Wrong concept IDs')).not.toBeInTheDocument();
        });

        it('marks an ICS file with entries that are not time units and explains the update although the source has fewer entries', async () => {
            const user = userEvent.setup();
            const chronostrat: ThesaurusData = {
                type: 'chronostratigraphy',
                displayName: 'ICS Chronostratigraphy',
                isActive: true,
                isElmoActive: false,
                exists: true,
                conceptCount: 184,
                lastUpdated: '2026-12-01T00:00:00Z',
                hasNonTimeUnits: true,
            };
            vi.mocked(fetch).mockResolvedValueOnce(
                Response.json({
                    localCount: 184,
                    remoteCount: 178,
                    updateAvailable: true,
                    lastUpdated: '2026-12-01T00:00:00Z',
                    reason: 'non_time_units',
                }),
            );

            const { rerender } = render(
                <ThesaurusCard thesauri={[chronostrat]} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />,
            );
            expect(screen.getByText('Not only time units')).toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /check for updates/i }));

            expect(
                await screen.findByText(
                    'The local file of ICS Chronostratigraphy contains entries that are not time units. Would you like to update the thesaurus?',
                ),
            ).toBeInTheDocument();
            expect(screen.queryByText(/but ICS Chronostratigraphy contains/)).not.toBeInTheDocument();
            expect(screen.getByRole('button', { name: /update now/i })).toBeEnabled();

            rerender(
                <ThesaurusCard
                    thesauri={[{ ...chronostrat, hasNonTimeUnits: false }]}
                    onActiveChange={mockOnActiveChange}
                    onElmoActiveChange={mockOnElmoActiveChange}
                />,
            );
            expect(screen.queryByText('Not only time units')).not.toBeInTheDocument();
        });

        it('displays correct display name for each thesaurus type in update message', async () => {
            const user = userEvent.setup();
            const scienceThesauri: ThesaurusData[] = [
                {
                    type: 'science_keywords',
                    displayName: 'Science Keywords',
                    isActive: true,
                    isElmoActive: true,
                    exists: true,
                    conceptCount: 2500,
                    lastUpdated: '2024-01-15T10:30:00Z',
                },
            ];

            global.fetch = vi.fn().mockImplementation(async () =>
                Response.json({
                    localCount: 2500,
                    remoteCount: 2600,
                    updateAvailable: true,
                    lastUpdated: '2024-01-15T10:30:00Z',
                }),
            );

            render(<ThesaurusCard thesauri={scienceThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            const checkButton = screen.getByRole('button', { name: /check for updates/i });
            await user.click(checkButton);

            const updateMessage = await screen.findByText(/Science Keywords contains/);
            expect(updateMessage).toBeInTheDocument();
        });

        it('shows MSL laboratory versions and the update reason', async () => {
            const user = userEvent.setup();
            global.fetch = vi.fn().mockImplementation(async () =>
                Response.json({
                    localCount: 119,
                    remoteCount: 118,
                    updateAvailable: true,
                    lastUpdated: '2026-07-21T12:00:00Z',
                    localVersion: '1.1',
                    remoteVersion: '1.2',
                    reason: 'new_version',
                }),
            );

            render(
                <ThesaurusCard
                    thesauri={[mslLaboratoriesThesaurus]}
                    onActiveChange={mockOnActiveChange}
                    onElmoActiveChange={mockOnElmoActiveChange}
                />,
            );

            await user.click(screen.getByRole('button', { name: /check for updates/i }));

            const updateMessage = await screen.findByText(/ERNIE contains 119 laboratories/);
            expect(updateMessage).toHaveTextContent('119 laboratories (v1.1)');
            expect(updateMessage).toHaveTextContent('118 laboratories (v1.2)');
            expect(updateMessage).toHaveTextContent('Update reason: new version');
        });

        it('shows CGI Simple Lithology source and remote content hashes', async () => {
            const user = userEvent.setup();
            const localSha = 'a'.repeat(64);
            const remoteSha = 'b'.repeat(64);
            global.fetch = vi.fn().mockImplementation(async () =>
                Response.json({
                    localCount: 265,
                    remoteCount: 265,
                    updateAvailable: true,
                    lastUpdated: '2026-08-25T12:00:00Z',
                    reason: 'Labels, definitions, or hierarchy relationships changed.',
                    localSha,
                    remoteSha,
                }),
            );
            const thesaurus: ThesaurusData = {
                type: 'simple_lithology',
                displayName: 'CGI Simple Lithology',
                isActive: true,
                isElmoActive: true,
                exists: true,
                conceptCount: 265,
                lastUpdated: '2026-08-25T12:00:00Z',
                sourceSha: localSha,
            };

            render(<ThesaurusCard thesauri={[thesaurus]} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);
            expect(screen.getByText('SHA-256 aaaaaaaaaaaa…')).toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /check for updates/i }));

            expect(await screen.findByText(/Update reason: Labels, definitions/)).toBeInTheDocument();
            expect(screen.getByText(/Content hash: aaaaaaaaaaaa… → bbbbbbbbbbbb…/)).toBeInTheDocument();
        });
    });

    describe('Empty state', () => {
        it('renders empty card when no thesauri provided', () => {
            render(<ThesaurusCard thesauri={[]} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            expect(screen.getByTestId('thesaurus-card')).toBeInTheDocument();
            expect(screen.queryByTestId('thesaurus-row-science_keywords')).not.toBeInTheDocument();
        });
    });

    describe('Version display and editing', () => {
        const versionedThesauri: ThesaurusData[] = [
            {
                type: 'analytical_methods',
                displayName: 'Analytical Methods',
                isActive: true,
                isElmoActive: true,
                version: '1-4',
                supportsVersioning: true,
                exists: true,
                conceptCount: 500,
                lastUpdated: '2024-06-01T12:00:00Z',
            },
        ];

        it('displays version badge when thesaurus has version and exists', () => {
            render(<ThesaurusCard thesauri={versionedThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            expect(screen.getByText('v1-4')).toBeInTheDocument();
        });

        it('displays version badge even when thesaurus does not exist yet', () => {
            const notDownloaded: ThesaurusData[] = [{ ...versionedThesauri[0], exists: false, conceptCount: 0, lastUpdated: null }];

            render(<ThesaurusCard thesauri={notDownloaded} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            expect(screen.getByText('Not yet downloaded')).toBeInTheDocument();
            expect(screen.getByText('v1-4')).toBeInTheDocument();
        });

        it('shows Change Version button for versioned thesauri', () => {
            render(<ThesaurusCard thesauri={versionedThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            expect(screen.getByRole('button', { name: /change version/i })).toBeInTheDocument();
        });

        it('does not show Change Version button for non-versioned thesauri', () => {
            render(<ThesaurusCard thesauri={mockThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            expect(screen.queryByRole('button', { name: /change version/i })).not.toBeInTheDocument();
        });

        it('shows version editor when Change Version is clicked', async () => {
            const user = userEvent.setup();

            render(<ThesaurusCard thesauri={versionedThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            await user.click(screen.getByRole('button', { name: /change version/i }));

            expect(screen.getByPlaceholderText('e.g. 1-4')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /^save$/i })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument();
        });

        it.each(['Enter', 'Save'])('updates the displayed version with %s and leaves the settings draft alone', async (action) => {
            const user = userEvent.setup();
            const onSubmit = vi.fn();
            const onExistsChange = vi.fn();
            global.fetch = vi
                .fn()
                .mockImplementation(async () =>
                    Response.json({ version: '1-5', exists: false, conceptCount: 0, lastUpdated: null, sourceSha: null }),
                );
            render(
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        onSubmit();
                    }}
                >
                    <ThesaurusCard
                        thesauri={versionedThesauri}
                        onActiveChange={mockOnActiveChange}
                        onElmoActiveChange={mockOnElmoActiveChange}
                        onExistsChange={onExistsChange}
                    />
                </form>,
            );
            await user.click(screen.getByRole('button', { name: 'Change Version' }));
            const input = screen.getByRole('textbox');
            await user.clear(input);
            await user.type(input, '1-5');
            if (action === 'Enter') await user.keyboard('{Enter}');
            else await user.click(screen.getByRole('button', { name: 'Save' }));

            expect(await screen.findByText('v1-5')).toBeInTheDocument();
            expect(screen.getByText('Not yet downloaded')).toBeInTheDocument();
            expect(onExistsChange).toHaveBeenCalledExactlyOnceWith('analytical_methods', false);
            await user.click(screen.getByRole('button', { name: 'Change Version' }));
            expect(screen.getByRole('textbox')).toHaveValue('1-5');
            await user.click(screen.getByRole('button', { name: 'Cancel' }));
            expect(global.fetch).toHaveBeenCalledTimes(1);
            expect(global.fetch).toHaveBeenCalledWith('/thesauri/analytical_methods/version', expect.objectContaining({ method: 'PATCH' }));
            expect(onSubmit).not.toHaveBeenCalled();
            expect(mockRouterReload).not.toHaveBeenCalled();
        });

        it.each([
            {
                reason: 'validation message',
                answer: () => Response.json({ message: 'Invalid', errors: { version: ['Unknown version.'] } }, { status: 422 }),
                message: 'Unknown version.',
            },
            { reason: 'server message', answer: () => Response.json({ error: 'Registry offline.' }, { status: 503 }), message: 'Registry offline.' },
            { reason: 'network failure', answer: () => Promise.reject(new TypeError('Failed to fetch')), message: 'Failed to fetch' },
        ])('keeps the version editor open and shows the $reason when saving fails', async ({ answer, message }) => {
            const user = userEvent.setup();
            global.fetch = vi.fn().mockImplementation(async () => answer());
            render(<ThesaurusCard thesauri={versionedThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            await user.click(screen.getByRole('button', { name: 'Change Version' }));
            await user.click(screen.getByRole('button', { name: 'Save' }));

            expect(await screen.findByText(message)).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
        });

        it('hides version editor when Cancel is clicked', async () => {
            const user = userEvent.setup();

            render(<ThesaurusCard thesauri={versionedThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            await user.click(screen.getByRole('button', { name: /change version/i }));
            await user.click(screen.getByRole('button', { name: /cancel/i }));

            expect(screen.queryByPlaceholderText('e.g. 1-4')).not.toBeInTheDocument();
        });

        it('shows validation error for invalid version format', async () => {
            const user = userEvent.setup();

            render(<ThesaurusCard thesauri={versionedThesauri} onActiveChange={mockOnActiveChange} onElmoActiveChange={mockOnElmoActiveChange} />);

            await user.click(screen.getByRole('button', { name: /change version/i }));
            const input = screen.getByPlaceholderText('e.g. 1-4');
            await user.clear(input);
            await user.type(input, 'invalid!');
            await user.click(screen.getByRole('button', { name: /^save$/i }));

            expect(screen.getByText(/version must be digits/i)).toBeInTheDocument();
        });
    });
});

it('keeps MSL vocabulary row and bulk selection independent from the other editors', async () => {
    const user = userEvent.setup();
    const ernie = vi.fn();
    const elmo = vi.fn();
    const msl = vi.fn();
    const bulk = vi.fn();
    render(
        <ThesaurusCard
            thesauri={mockThesauri.map((setting, index) => ({ ...setting, isElmoMslActive: index === 0 }))}
            onActiveChange={ernie}
            onElmoActiveChange={elmo}
            onElmoMslActiveChange={msl}
            onBulkElmoMslActiveChange={bulk}
        />,
    );
    await user.click(screen.getByRole('checkbox', { name: 'Platforms: ELMO-MSL active' }));
    expect(msl).toHaveBeenCalledWith('platforms', true);
    await user.click(screen.getByLabelText('Select all ELMO-MSL active for Thesauri'));
    expect(bulk).toHaveBeenCalledOnce();
    expect(bulk).toHaveBeenCalledWith(true);
    expect(ernie).not.toHaveBeenCalled();
    expect(elmo).not.toHaveBeenCalled();
});

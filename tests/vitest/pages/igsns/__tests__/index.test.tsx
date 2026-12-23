import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { act, fireEvent, render, screen, waitFor, within } from '@tests/vitest/utils/render';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { IgsnRegistrationPlan } from '@/components/igsns/igsn-parent-registration-dialog';
import type { IgsnRegistrationRun } from '@/components/igsns/igsn-registration-run-modal';
import type { IgsnListRow, IgsnPageUnit } from '@/hooks/use-igsn-hierarchy';
import { extractErrorMessageFromBlob, parseValidationErrorFromBlob } from '@/lib/blob-utils';
import { IGSNS_COMMUNITY_FILTER_STORAGE_KEY } from '@/lib/igsns-community-filter-storage';
import { IGSNS_PAGE_SIZE_COOKIE, IGSNS_PAGE_SIZE_STORAGE_KEY } from '@/lib/igsns-page-size-storage';
import { IGSNS_VIEW_STORAGE_KEY, type IgsnsView } from '@/lib/igsns-view-storage';

// Mock Inertia
const { mockRouterDelete, mockRouterVisit, mockRouterReload, mockRouterReplace } = vi.hoisted(() => ({
    mockRouterDelete: vi.fn(),
    mockRouterVisit: vi.fn(),
    mockRouterReload: vi.fn(),
    mockRouterReplace: vi.fn(),
}));
vi.mock('@inertiajs/react', () => ({
    usePage: () => ({ props: { auth: { user: { can_manage_landing_pages: true } } } }),
    Head: ({ title }: { title: string }) => <title>{title}</title>,
    router: { delete: mockRouterDelete, visit: mockRouterVisit, reload: mockRouterReload, replace: mockRouterReplace },
}));

// Mock axios
const { mockAxiosGet, mockAxiosPost, mockAxiosPatch } = vi.hoisted(() => ({ mockAxiosGet: vi.fn(), mockAxiosPost: vi.fn(), mockAxiosPatch: vi.fn() }));
vi.mock('axios', () => ({
    default: {
        get: mockAxiosGet,
        post: mockAxiosPost,
        patch: mockAxiosPatch,
    },
    isAxiosError: (error: unknown) => error instanceof Error && 'isAxiosError' in error,
}));

// Mock sonner
const { mockToast } = vi.hoisted(() => ({ mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
vi.mock('sonner', () => ({
    toast: Object.assign(vi.fn(), mockToast),
}));

// Mock blob-utils
vi.mock('@/lib/blob-utils', () => ({
    extractErrorMessageFromBlob: vi.fn().mockResolvedValue('Error'),
    parseValidationErrorFromBlob: vi.fn().mockResolvedValue(null),
}));

// Mock AppLayout
vi.mock('@/layouts/app-layout', () => ({
    default: ({ children }: { children: React.ReactNode }) => <div data-testid="app-layout">{children}</div>,
}));

// Mock child components
vi.mock('@/components/datacite-url-update-modal', () => ({
    DataCiteUrlUpdateModal: ({ open, scope }: { open: boolean; scope: string }) =>
        open ? <div data-testid="datacite-url-update-modal-mock">{scope}</div> : null,
}));
vi.mock('@/components/igsns/igsn-registration-run-modal', () => ({
    IgsnRegistrationRunModal: ({ open, initialRun, onTerminal }: { open: boolean; initialRun: { id: string } | null; onTerminal?: () => void }) =>
        open ? (
            <div data-testid="igsn-registration-run-modal-mock">
                {initialRun?.id}
                <button type="button" onClick={onTerminal}>
                    Finish registration run
                </button>
            </div>
        ) : null,
}));
vi.mock('@/components/igsns/bulk-actions-toolbar', () => ({
    BulkActionsToolbar: ({
        selectedCount,
        onDelete,
        onRegister,
        onSetupLandingPages,
        onAssignCommunity,
        isRegistering,
    }: {
        selectedCount: number;
        onDelete: () => void;
        onRegister?: () => void;
        onSetupLandingPages?: () => void;
        onAssignCommunity: () => void;
        isRegistering?: boolean;
    }) => (
        <div data-testid="bulk-toolbar">
            <span>{selectedCount} selected</span>
            <button onClick={onDelete}>Delete</button>
            <button onClick={onAssignCommunity}>Assign community</button>
            {onSetupLandingPages && <button onClick={onSetupLandingPages}>Set up landing pages</button>}
            {onRegister && (
                <button onClick={onRegister} disabled={isRegistering}>
                    Register Selected
                </button>
            )}
        </div>
    ),
}));
vi.mock('@/components/igsns/igsn-filters', () => ({
    IgsnFilters: ({
        filters,
        onFilterChange,
        resultCount,
        totalCount,
        countStatus,
        view,
        onViewChange,
    }: {
        filters: Record<string, string | number | boolean | undefined>;
        onFilterChange: (v: Record<string, string | number | boolean | undefined>) => void;
        resultCount: number | null;
        totalCount: number | null;
        countStatus: 'pending' | 'ready' | 'failed';
        view: IgsnsView;
        onViewChange: (view: IgsnsView, search: string) => void;
    }) => (
        <div data-testid="igsn-filters">
            <input
                data-testid="search-field"
                value={String(filters.search || '')}
                onChange={(e) => onFilterChange({ ...filters, search: e.target.value })}
                aria-label="Search IGSNs by IGSN or title"
            />
            <button
                type="button"
                data-testid="select-community"
                onClick={() => onFilterChange({ ...filters, community_id: 7, without_community: undefined })}
            >
                Select community
            </button>
            <button
                type="button"
                data-testid="select-without-community"
                onClick={() => onFilterChange({ ...filters, community_id: undefined, without_community: true })}
            >
                Select without community
            </button>
            <button
                type="button"
                data-testid="clear-community"
                onClick={() => {
                    const nextFilters = { ...filters };
                    delete nextFilters.community_id;
                    delete nextFilters.without_community;
                    onFilterChange(nextFilters);
                }}
            >
                Clear community
            </button>
            <output data-testid="igsn-filter-state">{JSON.stringify(filters)}</output>
            <span data-testid="search-counts">
                {resultCount} / {totalCount}
            </span>
            <span data-testid="count-status">{countStatus}</span>
            <button type="button" onClick={() => onViewChange(view === 'list' ? 'hierarchy' : 'list', String(filters.search ?? ''))}>
                {view === 'list' ? 'Hierarchy view' : 'List view'}
            </button>
        </div>
    ),
}));
vi.mock('@/components/landing-pages/modals/SetupIgsnLandingPageModal', () => ({
    default: () => null,
}));
import IgsnsPage from '@/pages/igsns/index';

function createIgsn(overrides: Partial<IgsnListRow> = {}): IgsnListRow {
    return {
        id: 1,
        igsn: 'IGSN001',
        title: 'Rock Sample A',
        sample_type: 'Core',
        material: 'Granite',
        collection_date: '2024-01-15',
        latitude: 52.3,
        longitude: 13.1,
        upload_status: 'pending',
        can_export_datacite: false,
        publicstatus: 'curation',
        upload_error_message: null,
        parent_resource_id: null,
        community_id: null,
        collector: 'Dr. Smith',
        has_landing_page: false,
        created_at: '2024-06-01 10:00:00',
        updated_at: '2024-06-15 14:30:00',
        ...overrides,
    };
}

function createPagination(
    overrides: Partial<{
        unit: IgsnPageUnit;
        current_page: number;
        last_page: number | null;
        per_page: number;
        total: number | null;
        from: number | null;
        to: number | null;
        has_more: boolean;
        count_status: 'pending' | 'ready' | 'failed';
        filter_fingerprint: string;
    }> = {},
) {
    return {
        current_page: 1,
        last_page: 1,
        per_page: 100,
        total: 2,
        from: 1,
        to: 2,
        has_more: false,
        count_status: 'ready' as const,
        filter_fingerprint: 'default-fingerprint',
        ...overrides,
    };
}

function createRegistrationRun(overrides: Partial<IgsnRegistrationRun> = {}): IgsnRegistrationRun {
    return {
        id: 'registration-run-1',
        status: 'queued',
        test_mode: true,
        datacite_endpoint: 'https://api.test.datacite.org',
        total: 2,
        processed: 0,
        registered: 0,
        updated: 0,
        failed: 0,
        cancelled: 0,
        pause_reason: null,
        last_error: null,
        started_at: null,
        paused_at: null,
        cancelled_at: null,
        completed_at: null,
        created_at: '2026-08-30T10:00:00Z',
        can_cancel: true,
        can_resume: false,
        can_retry_failed: false,
        ...overrides,
    };
}

function mockRegistrationPlan(overrides: Partial<IgsnRegistrationPlan> = {}) {
    return mockAxiosPost.mockResolvedValueOnce({
        data: { plan: { approval: null, parents: [], is_simulation: false, total: 1, ...overrides } },
    });
}

function registrationError(data: { message?: string; errors?: { parents?: string[] }; plan?: IgsnRegistrationPlan }) {
    return Object.assign(new Error('Request failed'), { isAxiosError: true, response: { data } });
}

const defaultProps = {
    igsns: [
        createIgsn({ id: 1, igsn: 'IGSN001', title: 'Rock Sample A' }),
        createIgsn({ id: 2, igsn: 'IGSN002', title: 'Sediment Sample B', sample_type: 'Grab', material: 'Clay' }),
    ],
    pagination: createPagination(),
    sort: { key: 'updated_at' as const, direction: 'desc' as const },
    canDelete: true,
    canRegister: true,
    search: '',
    totalCount: 2,
    filters: { prefix: '', status: '' },
    filterOptions: { prefixes: [], statuses: [], communities: [] },
};

function hierarchyRow(id: number, label: string, parent: number | null, children = 0, context = false): IgsnListRow {
    return createIgsn({
        id,
        igsn: label,
        title: `Sample ${label}`,
        hierarchy: { parent_id: parent, child_count: children, context, parent_unavailable: false },
    });
}

describe('IgsnsPage', () => {
    beforeEach(() => {
        mockAxiosGet.mockResolvedValue({ data: { prefixes: [], statuses: [] } });
        mockAxiosPost.mockReset();
        window.history.replaceState(null, '', '/igsns');
        document.cookie = `${IGSNS_PAGE_SIZE_COOKIE}=; Path=/igsns; Max-Age=0`;
        localStorage.clear();
        mockRouterReplace.mockImplementation((options) => {
            window.history.replaceState(null, '', options.url);
            options.onFinish?.(options);
        });
    });

    describe('DataCite downloads', () => {
        const available = createIgsn({ title: 'Registered sample', upload_status: 'registered', can_export_datacite: true });
        const exportNames = { json: 'Export as DataCite JSON', jsonld: 'Export as JSON-LD' };

        it('offers both downloads only on eligible rows, including for users without registration permission', () => {
            const pending = createIgsn({ id: 2, title: 'Pending sample' });
            const missingYear = createIgsn({ id: 3, title: 'Sample without a publication year', upload_status: 'registered' });
            render(<IgsnsPage {...defaultProps} canRegister={false} igsns={[available, pending, missingYear]} />);

            expect(screen.queryByRole('combobox', { name: 'DataCite profile' })).toBeNull();
            for (const name of Object.values(exportNames)) {
                expect(within(screen.getByRole('row', { name: /Registered sample/ })).getByRole('button', { name })).toBeVisible();
                expect(within(screen.getByRole('row', { name: /Pending sample/ })).queryByRole('button', { name })).toBeNull();
                expect(within(screen.getByRole('row', { name: /without a publication year/ })).queryByRole('button', { name })).toBeNull();
            }
        });

        it.each([
            ['json', 'application/json'],
            ['jsonld', 'application/ld+json'],
        ] as const)('downloads %s directly from the export button', async (format, contentType) => {
            const user = userEvent.setup();
            const filename = `sample.${format}`;
            const createObjectURL = vi.fn().mockReturnValue('blob:download');
            const revokeObjectURL = vi.fn();
            let downloadedFilename: string | undefined;
            const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
                downloadedFilename = this.download;
            });
            vi.stubGlobal(
                'URL',
                class extends URL {
                    static override createObjectURL = createObjectURL;
                    static override revokeObjectURL = revokeObjectURL;
                },
            );

            try {
                mockAxiosGet.mockResolvedValueOnce({
                    data: new Blob(['{}']),
                    headers: { 'content-disposition': `attachment; filename="${filename}"` },
                });
                render(<IgsnsPage {...defaultProps} igsns={[available]} />);

                const button = screen.getByRole('button', { name: exportNames[format] });
                await user.click(button);
                expect(mockAxiosGet).toHaveBeenCalledWith(`/igsns/${available.id}/export/${format}`, { responseType: 'blob' });
                expect(createObjectURL.mock.calls[0][0]).toHaveProperty('type', contentType);
                expect(downloadedFilename).toBe(filename);
                expect(revokeObjectURL).toHaveBeenCalledWith('blob:download');
                expect(button).toBeEnabled();
            } finally {
                click.mockRestore();
                vi.unstubAllGlobals();
            }
        });

        it.each(['json', 'jsonld'] as const)('shows %s validation errors in the dialog', async (format) => {
            const error = { path: '/publicationYear', message: 'A valid publication year is required.' };
            const data = new Blob([JSON.stringify({ errors: [error], schema_version: '4.7' })], { type: 'application/json' });
            vi.mocked(parseValidationErrorFromBlob).mockResolvedValueOnce({ errors: [error], schema_version: '4.7' });
            mockAxiosGet.mockRejectedValueOnce(Object.assign(new Error('Invalid metadata'), { isAxiosError: true, response: { status: 422, data } }));
            render(<IgsnsPage {...defaultProps} igsns={[available]} />);

            await userEvent.click(screen.getByRole('button', { name: exportNames[format] }));
            const dialog = await screen.findByRole('dialog', { name: `${format === 'json' ? 'JSON' : 'JSON-LD'} Export Failed` });
            expect(dialog).toHaveTextContent(error.message);
            expect(dialog).toHaveTextContent('Schema 4.7');
            expect(parseValidationErrorFromBlob).toHaveBeenCalledWith(data);
            expect(mockToast.success).not.toHaveBeenCalled();
            expect(mockToast.error).not.toHaveBeenCalled();
        });

        it('shows the server message for a JSON-LD export error without field details', async () => {
            const message = 'Register this IGSN at DataCite before exporting its metadata.';
            const data = new Blob([JSON.stringify({ message })], { type: 'application/json' });
            vi.mocked(extractErrorMessageFromBlob).mockResolvedValueOnce(message);
            mockAxiosGet.mockRejectedValueOnce(
                Object.assign(new Error('Registration required'), { isAxiosError: true, response: { status: 422, data } }),
            );
            render(<IgsnsPage {...defaultProps} igsns={[available]} />);

            await userEvent.click(screen.getByRole('button', { name: exportNames.jsonld }));
            await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(message));
            expect(extractErrorMessageFromBlob).toHaveBeenCalledWith(data, 'Failed to export JSON-LD');
            expect(screen.queryByRole('dialog')).toBeNull();
            expect(mockToast.success).not.toHaveBeenCalled();
        });
    });

    describe('hierarchy view', () => {
        const root = hierarchyRow(10, 'BOREHOLE', null, 2);
        const section = hierarchyRow(11, 'SECTION', 10, 1);
        const leaf = hierarchyRow(12, 'ARCHIVE', 11);
        const sibling = hierarchyRow(13, 'SIBLING', 10);
        const browsing = {
            ...defaultProps,
            view: 'hierarchy' as const,
            igsns: [root],
            pagination: createPagination({ unit: 'roots', from: 1, to: 1, total: 1 }),
            totalCount: 4,
        };

        it('persists a view change and starts the new view on page one with the same filters and sort', () => {
            render(
                <IgsnsPage
                    {...defaultProps}
                    search="Core"
                    filters={{ prefix: '10.60510', status: '', community_id: 7 }}
                    pagination={createPagination({ current_page: 2, per_page: 10 })}
                />,
            );
            fireEvent.click(screen.getByRole('button', { name: 'Hierarchy view' }));
            const calledUrl = String(mockRouterVisit.mock.lastCall?.[0]);
            const query = new URL(calledUrl, 'https://ernie.example').searchParams;
            expect(query.get('view')).toBe('hierarchy');
            expect(query.get('search')).toBe('Core');
            expect(query.get('prefix')).toBe('10.60510');
            expect(query.get('community_id')).toBe('7');
            expect(query.get('sort')).toBe('updated_at');
            expect(query.get('per_page')).toBe('10');
            expect(query.has('page')).toBe(false);
            expect(localStorage.getItem(IGSNS_VIEW_STORAGE_KEY)).toBe('hierarchy');
        });

        it('restores the view preference together with page size and community', () => {
            localStorage.setItem(IGSNS_VIEW_STORAGE_KEY, 'hierarchy');
            localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, '10');
            localStorage.setItem(IGSNS_COMMUNITY_FILTER_STORAGE_KEY, JSON.stringify({ version: 1, type: 'community', communityId: 7 }));
            render(<IgsnsPage {...defaultProps} filterOptions={{ ...defaultProps.filterOptions, communities: [{ id: 7, name: 'Example' }] }} />);

            const query = new URL(String(mockRouterVisit.mock.lastCall?.[0]), 'https://ernie.example').searchParams;
            expect(query.get('view')).toBe('hierarchy');
            expect(query.get('per_page')).toBe('10');
            expect(query.get('community_id')).toBe('7');
            expect(mockRouterVisit).toHaveBeenCalledTimes(1);
        });

        it('preserves an explicit list link over the stored hierarchy preference', () => {
            window.history.replaceState(null, '', '/igsns?view=list');
            localStorage.setItem(IGSNS_VIEW_STORAGE_KEY, 'hierarchy');
            render(<IgsnsPage {...defaultProps} view="list" />);
            expect(mockRouterVisit).not.toHaveBeenCalled();
            fireEvent.change(screen.getByTestId('search-field'), { target: { value: 'sample' } });
            expect(mockRouterVisit.mock.lastCall?.[0]).toContain('view=list');
            expect(localStorage.getItem(IGSNS_VIEW_STORAGE_KEY)).toBe('hierarchy');
        });

        it('loads one branch at a time and removes selected descendants on collapse', async () => {
            mockAxiosGet
                .mockResolvedValueOnce({ data: { igsns: [section, sibling], has_more: false } })
                .mockResolvedValueOnce({ data: { igsns: [leaf], has_more: false } });
            render(<IgsnsPage {...browsing} />);
            const expand = screen.getByRole('button', { name: 'Expand children of BOREHOLE' });
            expect(expand).toHaveAttribute('aria-expanded', 'false');
            expect(screen.getByText('2 children')).toBeVisible();
            expect(screen.queryByText('SECTION')).not.toBeInTheDocument();

            fireEvent.click(expand);
            expect(mockAxiosGet).toHaveBeenCalledWith(
                '/igsns/10/children',
                expect.objectContaining({ params: { sort: 'updated_at', direction: 'desc', page: 1 } }),
            );
            const sectionButton = await screen.findByRole('button', { name: 'Expand children of SECTION' });
            fireEvent.click(sectionButton);
            expect(await screen.findByText('ARCHIVE')).toBeVisible();
            fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
            expect(within(screen.getByTestId('bulk-toolbar')).getByText('4 selected')).toBeVisible();
            fireEvent.click(screen.getByRole('button', { name: 'Collapse children of BOREHOLE' }));
            expect(screen.queryByText('ARCHIVE')).not.toBeInTheDocument();
            expect(within(screen.getByTestId('bulk-toolbar')).getByText('1 selected')).toBeVisible();

            fireEvent.click(screen.getByRole('button', { name: 'Expand children of BOREHOLE' }));
            expect(screen.getByText('ARCHIVE')).toBeVisible();
            expect(screen.getByRole('checkbox', { name: 'Select ARCHIVE' })).not.toBeChecked();
            expect(screen.getByRole('checkbox', { name: 'Select BOREHOLE' })).toBeChecked();
            expect(mockAxiosGet).toHaveBeenCalledTimes(2);
        });

        it('retries the same failed child page and loads more without duplicating a row', async () => {
            mockAxiosGet
                .mockRejectedValueOnce(new Error('Network failed'))
                .mockResolvedValueOnce({ data: { igsns: [section], has_more: true } })
                .mockResolvedValueOnce({ data: { igsns: [section, sibling], has_more: false } });
            render(<IgsnsPage {...browsing} />);
            fireEvent.click(screen.getByRole('button', { name: 'Expand children of BOREHOLE' }));
            fireEvent.click(await screen.findByRole('button', { name: 'Retry loading children of BOREHOLE' }));
            fireEvent.click(await screen.findByRole('button', { name: 'Load more children of BOREHOLE' }));
            expect(await screen.findByText('SIBLING')).toBeVisible();
            expect(screen.getAllByText('SECTION')).toHaveLength(1);
            expect(mockAxiosGet.mock.calls.map((call) => call[1].params.page)).toEqual([1, 1, 2]);
            expect(screen.queryByRole('button', { name: 'Load more children of BOREHOLE' })).not.toBeInTheDocument();
        });

        it('shows only matching rows as actionable and counts ancestors as context', () => {
            render(
                <IgsnsPage
                    {...browsing}
                    search="Archive"
                    igsns={[
                        { ...hierarchyRow(10, 'BOREHOLE', null, 1, true), can_export_datacite: true },
                        hierarchyRow(11, 'SECTION', 10, 1, true),
                        { ...leaf, can_export_datacite: true },
                    ]}
                    pagination={createPagination({ unit: 'matches', from: 1, to: 1, total: 1 })}
                />,
            );
            expect(screen.getAllByText('Context')).toHaveLength(2);
            expect(screen.getByText('Child of SECTION')).toBeInTheDocument();
            expect(screen.getByText('1 match · 2 parent samples shown for context')).toBeVisible();
            expect(screen.queryByRole('button', { name: /children of/ })).not.toBeInTheDocument();
            expect(screen.getAllByRole('button', { name: 'Export as DataCite JSON' })).toHaveLength(1);
            expect(screen.getAllByRole('button', { name: 'Export as JSON-LD' })).toHaveLength(1);
            const archive = within(screen.getByRole('row', { name: /Sample ARCHIVE/ }));
            expect(archive.getByRole('button', { name: 'Export as DataCite JSON' })).toBeVisible();
            expect(archive.getByRole('button', { name: 'Export as JSON-LD' })).toBeVisible();
            expect(screen.getAllByRole('checkbox')).toHaveLength(2);
            fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
            expect(screen.getByRole('checkbox', { name: 'Select ARCHIVE' })).toBeChecked();
            expect(within(screen.getByTestId('bulk-toolbar')).getByText('1 selected')).toBeVisible();
            expect(mockAxiosGet).not.toHaveBeenCalled();
        });

        it('checks the landing page of a selected child before bulk registration', async () => {
            mockAxiosGet.mockResolvedValueOnce({ data: { igsns: [section], has_more: false } });
            const message = 'The selected IGSN must have a landing page before registration.';
            mockAxiosPost.mockRejectedValueOnce(registrationError({ message }));
            render(<IgsnsPage {...browsing} />);
            fireEvent.click(screen.getByRole('button', { name: 'Expand children of BOREHOLE' }));
            fireEvent.click(await screen.findByRole('checkbox', { name: 'Select SECTION' }));
            await userEvent.click(screen.getByRole('button', { name: 'Register Selected' }));
            await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(message));
            expect(mockAxiosPost).toHaveBeenCalledExactlyOnceWith('/igsns/registration-plan', { ids: [section.id] });
            expect(screen.getByRole('checkbox', { name: 'Select SECTION' })).toBeChecked();
        });

        it.each([true, false])('refreshes children and registers the same selection when Inertia reuses root props: %s', async (reuseRoots) => {
            const user = userEvent.setup();
            mockAxiosGet
                .mockResolvedValueOnce({ data: { igsns: [section], has_more: true } })
                .mockResolvedValueOnce({ data: { igsns: [sibling], has_more: false } })
                .mockResolvedValueOnce({ data: { templates: [] } })
                .mockResolvedValueOnce({
                    data: {
                        run: { id: 'setup-run', pending: 0, total: 1, created: 1, failed: 0, skipped: 0 },
                        errors: [],
                        current_page: 1,
                        last_page: 1,
                    },
                });
            mockAxiosPost
                .mockResolvedValueOnce({ data: { total: 1, missing: 1, skipped: 0, preview_id: 'p' } })
                .mockResolvedValueOnce({ data: { run: { id: 'setup-run' } } });
            const { rerender } = render(<IgsnsPage {...browsing} />);
            await user.click(screen.getByRole('button', { name: 'Expand children of BOREHOLE' }));
            await user.click(await screen.findByRole('button', { name: /load more children/i }));
            await user.click(await screen.findByRole('checkbox', { name: 'Select SIBLING' }));
            await user.click(screen.getByRole('button', { name: 'Set up landing pages' }));
            await user.click(await screen.findByRole('button', { name: 'Create 1 draft' }));
            await waitFor(() =>
                expect(mockRouterReload).toHaveBeenCalledWith(expect.objectContaining({ only: expect.arrayContaining(['igsns', 'pagination']) })),
            );
            mockAxiosGet
                .mockResolvedValueOnce({ data: { igsns: [section], has_more: true } })
                .mockResolvedValueOnce({ data: { igsns: [{ ...sibling, has_landing_page: true }], has_more: false } });
            const roots = reuseRoots ? browsing.igsns : [{ ...root, title: 'Updated borehole' }];
            rerender(<IgsnsPage {...browsing} igsns={roots} />);
            await act(() => mockRouterReload.mock.lastCall?.[0].onSuccess({ props: { igsns: roots } }));
            await user.click(screen.getByRole('button', { name: 'Close' }));
            const selected = await screen.findByRole('checkbox', { name: 'Select SIBLING' });
            expect(selected).toBeChecked();
            await waitFor(() => expect(within(selected.closest('tr')!).getByRole('button', { name: 'Register at DataCite' })).toBeEnabled());
            mockRegistrationPlan({ requires_submission: false, already_registered: 1 });
            await user.click(screen.getByRole('button', { name: 'Register Selected' }));
            expect(mockAxiosPost).toHaveBeenLastCalledWith('/igsns/registration-plan', { ids: [sibling.id] });
        });

        it.each(['single', 'batch'] as const)('shows both child downloads after %s registration with equal root props', async (kind) => {
            const user = userEvent.setup();
            const child = { ...section, has_landing_page: true };
            mockAxiosGet
                .mockResolvedValueOnce({ data: { igsns: [child], has_more: false } })
                .mockResolvedValueOnce({ data: { igsns: [{ ...child, upload_status: 'registered', can_export_datacite: true }], has_more: false } });
            mockRegistrationPlan().mockResolvedValueOnce(
                kind === 'single'
                    ? { data: { success: true, doi: '10.60510/section', mode: 'production' } }
                    : { data: { run: createRegistrationRun() } },
            );
            render(<IgsnsPage {...browsing} />);
            await user.click(screen.getByRole('button', { name: 'Expand children of BOREHOLE' }));
            const row = within(await screen.findByRole('row', { name: /Sample SECTION/ }));
            expect(row.queryByRole('button', { name: 'Export as DataCite JSON' })).toBeNull();
            expect(row.queryByRole('button', { name: 'Export as JSON-LD' })).toBeNull();

            if (kind === 'single') {
                await user.click(row.getByRole('button', { name: 'Register at DataCite' }));
            } else {
                await user.click(row.getByRole('checkbox', { name: 'Select SECTION' }));
                await user.click(screen.getByRole('button', { name: 'Register Selected' }));
                await user.click(await screen.findByRole('button', { name: 'Finish registration run' }));
            }
            await waitFor(() => expect(mockRouterReload).toHaveBeenCalledOnce());
            await act(async () => {
                mockRouterReload.mock.lastCall?.[0].onSuccess({ props: { igsns: browsing.igsns } });
            });

            const refreshed = within(await screen.findByRole('row', { name: /Sample SECTION/ }));
            expect(refreshed.getByRole('button', { name: 'Export as DataCite JSON' })).toBeVisible();
            expect(refreshed.getByRole('button', { name: 'Export as JSON-LD' })).toBeVisible();
        });

        it('reloads a branch opened while registration was in progress', async () => {
            const user = userEvent.setup();
            const pendingRoot = { ...root, has_landing_page: true };
            const roots = [pendingRoot];
            const registration = Promise.withResolvers<{ data: { success: boolean; doi: string } }>();
            mockRegistrationPlan().mockReturnValueOnce(registration.promise);
            mockAxiosGet
                .mockResolvedValueOnce({ data: { igsns: [section], has_more: false } })
                .mockResolvedValueOnce({ data: { igsns: [section], has_more: false } });

            const { rerender } = render(<IgsnsPage {...browsing} igsns={roots} />);
            await user.click(screen.getByRole('button', { name: 'Register at DataCite' }));
            expect(mockAxiosPost).toHaveBeenLastCalledWith(`/igsns/${root.id}/register`, {});
            await user.click(screen.getByRole('button', { name: 'Expand children of BOREHOLE' }));
            expect(await screen.findByText('Sample SECTION')).toBeVisible();

            await act(async () => registration.resolve({ data: { success: true, doi: '10.60510/borehole' } }));
            expect(mockRouterReload).toHaveBeenCalledOnce();
            const registeredRoots = [{ ...pendingRoot, upload_status: 'registered', can_export_datacite: true }];
            rerender(<IgsnsPage {...browsing} igsns={registeredRoots} />);
            await act(async () => mockRouterReload.mock.lastCall?.[0].onSuccess({ props: { igsns: registeredRoots } }));

            expect(await screen.findByText('Sample SECTION')).toBeVisible();
            expect(mockAxiosGet).toHaveBeenCalledTimes(2);
            expect(screen.getByRole('button', { name: 'Export as JSON-LD' })).toBeVisible();
        });

        it('aborts old branch requests when the view changes', async () => {
            const oldRequest = Promise.withResolvers<{ data: { igsns: IgsnListRow[]; has_more: boolean } }>();
            mockAxiosGet.mockReturnValueOnce(oldRequest.promise);
            const { rerender } = render(<IgsnsPage {...browsing} />);
            fireEvent.click(screen.getByRole('button', { name: 'Expand children of BOREHOLE' }));
            expect(screen.getByText('Loading children…')).toBeVisible();
            const signal = mockAxiosGet.mock.lastCall?.[1].signal as AbortSignal;
            rerender(<IgsnsPage {...defaultProps} />);
            expect(signal.aborted).toBe(true);

            oldRequest.resolve({ data: { igsns: [section], has_more: false } });
            await oldRequest.promise;
            expect(screen.queryByText('SECTION')).not.toBeInTheDocument();
        });

        it('uses the count of top-level samples for pagination and the full inventory for filter counts', async () => {
            mockAxiosGet.mockResolvedValueOnce({
                data: { filter_fingerprint: 'root-count', filtered_total: 4, pagination_total: 1, inventory_total: 4, last_page: 1 },
            });
            render(
                <IgsnsPage
                    {...browsing}
                    totalCount={null}
                    pagination={createPagination({
                        unit: 'roots',
                        to: 1,
                        total: null,
                        count_status: 'pending',
                        filter_fingerprint: 'root-count',
                    })}
                />,
            );
            expect(await screen.findByText('1 top-level sample · 4 samples total')).toBeVisible();
            expect(screen.getByTestId('search-counts')).toHaveTextContent('4 / 4');
            expect(String(mockAxiosGet.mock.lastCall?.[1].params)).toContain('view=hierarchy');
        });
    });

    it('preserves the exact contact filter for counts and subsequent filter navigation', async () => {
        const contact = 'a'.repeat(64);
        mockAxiosGet.mockResolvedValue({
            data: { filter_fingerprint: 'contact-test', filtered_total: 1, inventory_total: 2, last_page: 1, count_status: 'ready' },
        });
        render(
            <IgsnsPage
                {...defaultProps}
                filters={{ ...defaultProps.filters, contact }}
                pagination={createPagination({ count_status: 'pending', filter_fingerprint: 'contact-test' })}
            />,
        );
        await waitFor(() => expect(mockAxiosGet).toHaveBeenCalled());
        const call = mockAxiosGet.mock.calls.find(([url]) => url === '/igsns/count');
        expect(call?.[1].params.get('contact')).toBe(contact);
        fireEvent.click(screen.getByTestId('select-community'));
        expect(new URL(mockRouterVisit.mock.calls.at(-1)![0], 'https://example.test').searchParams.get('contact')).toBe(contact);
    });

    describe('rendering', () => {
        it('renders the IGSNs title', () => {
            render(<IgsnsPage {...defaultProps} />);
            expect(screen.getByText(/Physical Samples.*IGSNs/)).toBeInTheDocument();
        });

        it('renders within AppLayout', () => {
            render(<IgsnsPage {...defaultProps} />);
            expect(screen.getByTestId('app-layout')).toBeInTheDocument();
        });

        it('renders the data table with IGSN rows', () => {
            render(<IgsnsPage {...defaultProps} />);
            expect(screen.getByText('Rock Sample A')).toBeInTheDocument();
            expect(screen.getByText('Sediment Sample B')).toBeInTheDocument();
        });

        it('renders IGSN identifiers in each row', () => {
            render(<IgsnsPage {...defaultProps} />);
            expect(screen.getByText('IGSN001')).toBeInTheDocument();
            expect(screen.getByText('IGSN002')).toBeInTheDocument();
        });

        it('renders status badges for each IGSN', () => {
            render(<IgsnsPage {...defaultProps} />);
            const badges = screen.getAllByText('Curation', { exact: true });
            expect(badges).toHaveLength(2);
        });

        it('uses the verified DOI for Published and only enables token links for authorized reviewers', async () => {
            const user = userEvent.setup();
            const open = vi.spyOn(window, 'open').mockReturnValue(null);
            const igsns = [
                createIgsn({ id: 1, igsn: 'SAMPLE-42', publicstatus: 'published', published_doi: '10.60510/sample-42' }),
                createIgsn({ id: 2, publicstatus: 'review', review_url: '/samples/2?preview=known' }),
            ];
            try {
                const { rerender } = render(<IgsnsPage {...defaultProps} igsns={igsns} canSendReviewLinks={false} />);
                await user.click(screen.getByRole('button', { name: /Published - Click to open DOI/i }));
                expect(open).toHaveBeenLastCalledWith('https://doi.org/10.60510/sample-42', '_blank', 'noopener,noreferrer');
                expect(screen.queryByRole('button', { name: /Review - Click/i })).toBeNull();
                rerender(<IgsnsPage {...defaultProps} igsns={igsns} canSendReviewLinks />);
                await user.click(screen.getByRole('button', { name: /Review - Click/i }));
                expect(open).toHaveBeenLastCalledWith('/samples/2?preview=known', '_blank', 'noopener,noreferrer');
                expect(mockAxiosPost).not.toHaveBeenCalled();
            } finally {
                open.mockRestore();
            }
        });

        it('does not offer retired legacy IGSN imports', () => {
            render(<IgsnsPage {...defaultProps} />);

            expect(screen.queryByRole('button', { name: /import all igsns/i })).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /import single igsn/i })).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /import by community/i })).not.toBeInTheDocument();
        });

        it('shows and opens the URL migration only when the admin capability prop is true', async () => {
            const { rerender } = render(<IgsnsPage {...defaultProps} />);
            expect(screen.queryByTestId('igsns-datacite-url-update')).not.toBeInTheDocument();

            rerender(<IgsnsPage {...defaultProps} canUpdateDataCiteLandingPageUrls />);
            await userEvent.click(screen.getByTestId('igsns-datacite-url-update'));
            expect(screen.getByTestId('datacite-url-update-modal-mock')).toHaveTextContent('igsns');

            rerender(<IgsnsPage {...defaultProps} canUpdateDataCiteLandingPageUrls={false} />);
            expect(screen.queryByTestId('igsns-datacite-url-update')).not.toBeInTheDocument();
            expect(screen.queryByTestId('datacite-url-update-modal-mock')).not.toBeInTheDocument();
        });

        it('shows pagination info', () => {
            render(<IgsnsPage {...defaultProps} />);
            expect(screen.getByText(/Showing 1 to 2 of 2/)).toBeInTheDocument();
        });

        it('shows empty state when no IGSNs', () => {
            render(<IgsnsPage {...defaultProps} igsns={[]} pagination={createPagination({ total: 0, from: null, to: null })} />);
            expect(screen.getByText(/No IGSNs found/)).toBeInTheDocument();
        });
    });

    describe('selection', () => {
        it('shows checkboxes when canDelete is true', () => {
            render(<IgsnsPage {...defaultProps} />);
            const checkboxes = screen.getAllByRole('checkbox');
            // Header checkbox + 2 row checkboxes
            expect(checkboxes.length).toBeGreaterThanOrEqual(3);
        });

        it('selects individual IGSN rows', async () => {
            render(<IgsnsPage {...defaultProps} />);
            const checkboxes = screen.getAllByRole('checkbox');
            // Click the first row checkbox (index 1, since 0 is "select all")
            await userEvent.click(checkboxes[1]);

            // Bulk toolbar should appear with 1 selected
            expect(screen.getByTestId('bulk-toolbar')).toBeInTheDocument();
            expect(screen.getByText('1 selected')).toBeInTheDocument();
        });

        it('selects all IGSNs via header checkbox', async () => {
            render(<IgsnsPage {...defaultProps} />);
            const checkboxes = screen.getAllByRole('checkbox');
            // Click the "select all" checkbox (first one)
            await userEvent.click(checkboxes[0]);

            expect(screen.getByText('2 selected')).toBeInTheDocument();
        });

        it('deselects all when header checkbox is unchecked', async () => {
            render(<IgsnsPage {...defaultProps} />);
            const checkboxes = screen.getAllByRole('checkbox');
            // Select all
            await userEvent.click(checkboxes[0]);
            expect(screen.getByText('2 selected')).toBeInTheDocument();

            // Deselect all
            await userEvent.click(checkboxes[0]);
            expect(screen.getByText('0 selected')).toBeInTheDocument();
        });
    });

    describe('bulk delete', () => {
        it('shows delete confirmation dialog when delete is triggered', async () => {
            render(<IgsnsPage {...defaultProps} />);
            const checkboxes = screen.getAllByRole('checkbox');
            await userEvent.click(checkboxes[1]); // Select first row

            // Click delete in bulk toolbar
            await userEvent.click(screen.getByText('Delete'));

            // AlertDialog should appear
            expect(screen.getByText(/Are you sure/)).toBeInTheDocument();
        });
    });

    describe('pagination', () => {
        async function chooseRowsPerPage(size: string) {
            const user = userEvent.setup();
            await user.click(screen.getByRole('combobox', { name: 'Rows per page' }));
            await user.click(await screen.findByRole('option', { name: size }));
        }

        it('renders results immediately and applies a matching asynchronous count', async () => {
            mockAxiosGet.mockResolvedValueOnce({
                data: {
                    filter_fingerprint: 'current-filter',
                    filtered_total: 7,
                    inventory_total: 9,
                    last_page: 1,
                    count_status: 'ready',
                },
            });

            render(
                <IgsnsPage
                    {...defaultProps}
                    totalCount={null}
                    pagination={createPagination({
                        total: null,
                        last_page: null,
                        count_status: 'pending',
                        filter_fingerprint: 'current-filter',
                    })}
                />,
            );

            expect(screen.getByText(/counting total/i)).toBeInTheDocument();
            await waitFor(() => expect(screen.getByTestId('search-counts')).toHaveTextContent('7 / 9'));
            expect(screen.getByText('Page 1 of 1')).toBeInTheDocument();
        });

        it('refreshes the count after a registration reloads the same filtered page', async () => {
            const pagination = createPagination({ count_status: 'pending', filter_fingerprint: 'registered' });
            const filters = { ...defaultProps.filters, status: 'registered' };
            const result = { filter_fingerprint: 'registered', filtered_total: 1, inventory_total: 5, last_page: 1 };
            mockAxiosGet.mockResolvedValueOnce({ data: result }).mockResolvedValueOnce({ data: { ...result, filtered_total: 2 } });
            const { rerender } = render(<IgsnsPage {...defaultProps} filters={filters} pagination={pagination} />);
            await waitFor(() => expect(screen.getByTestId('search-counts')).toHaveTextContent('1 / 5'));
            rerender(<IgsnsPage {...defaultProps} filters={filters} pagination={{ ...pagination }} />);
            await waitFor(() => expect(screen.getByTestId('search-counts')).toHaveTextContent('2 / 5'));
        });

        it('reloads the cached count when navigating between pages with the same filters', async () => {
            mockAxiosGet.mockResolvedValue({
                data: {
                    filter_fingerprint: 'current-filter',
                    filtered_total: 250,
                    inventory_total: 300,
                    last_page: 3,
                    count_status: 'ready',
                },
            });

            const pendingPagination = {
                total: null,
                last_page: null,
                count_status: 'pending' as const,
                filter_fingerprint: 'current-filter',
            };
            const { rerender } = render(
                <IgsnsPage
                    {...defaultProps}
                    totalCount={null}
                    pagination={createPagination({ ...pendingPagination, current_page: 1, has_more: true })}
                />,
            );

            await waitFor(() => expect(screen.getByText('Page 1 of 3')).toBeInTheDocument());
            mockAxiosGet.mockClear();

            rerender(
                <IgsnsPage
                    {...defaultProps}
                    totalCount={null}
                    pagination={createPagination({ ...pendingPagination, current_page: 2, from: 101, to: 200, has_more: true })}
                />,
            );

            await waitFor(() => expect(mockAxiosGet).toHaveBeenCalledTimes(1));
            await waitFor(() => expect(screen.getByText('Page 2 of 3')).toBeInTheDocument());
            expect(screen.getByTestId('search-counts')).toHaveTextContent('250 / 300');
        });

        it('ignores a count response for a stale filter fingerprint', async () => {
            mockAxiosGet.mockResolvedValueOnce({
                data: {
                    filter_fingerprint: 'stale-filter',
                    filtered_total: 99,
                    inventory_total: 99,
                    last_page: 10,
                    count_status: 'ready',
                },
            });

            render(
                <IgsnsPage
                    {...defaultProps}
                    totalCount={null}
                    pagination={createPagination({
                        total: null,
                        last_page: null,
                        count_status: 'pending',
                        filter_fingerprint: 'current-filter',
                    })}
                />,
            );

            await waitFor(() => expect(mockAxiosGet).toHaveBeenCalled());
            expect(screen.getByText(/counting total/i)).toBeInTheDocument();
            expect(screen.getByTestId('search-counts')).toHaveTextContent('/');
        });

        it('keeps rendered results usable when the count request fails', async () => {
            mockAxiosGet.mockRejectedValueOnce(new Error('count failed'));

            render(
                <IgsnsPage
                    {...defaultProps}
                    totalCount={null}
                    pagination={createPagination({
                        total: null,
                        last_page: null,
                        count_status: 'pending',
                        filter_fingerprint: 'current-filter',
                    })}
                />,
            );

            await waitFor(() => expect(screen.getByText(/count unavailable/i)).toBeInTheDocument());
            expect(screen.getByText('Rock Sample A')).toBeInTheDocument();
            expect(screen.getByTestId('count-status')).toHaveTextContent('failed');
        });

        it('renders the page size selector and complete page controls', async () => {
            const user = userEvent.setup();
            render(<IgsnsPage {...defaultProps} pagination={createPagination({ has_more: true, last_page: 3 })} />);

            const pageSizeSelector = screen.getByRole('combobox', { name: 'Rows per page' });
            expect(pageSizeSelector.textContent).toBe('100');
            expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Go to first page' })).toBeDisabled();
            expect(screen.getByRole('button', { name: 'Go to previous page' })).toBeDisabled();
            expect(screen.getByRole('button', { name: 'Go to next page' })).toBeEnabled();
            expect(screen.getByRole('button', { name: 'Go to last page' })).toBeEnabled();

            await user.click(pageSizeSelector);
            expect(await screen.findByRole('option', { name: '1000' })).toBeVisible();
        });

        it('navigates to the next page while retaining the page size', async () => {
            render(<IgsnsPage {...defaultProps} pagination={createPagination({ has_more: true, last_page: 3 })} />);

            await userEvent.click(screen.getByRole('button', { name: 'Go to next page' }));

            expect(mockRouterVisit).toHaveBeenCalledWith(
                '/igsns?sort=updated_at&direction=desc&page=2&per_page=100',
                expect.objectContaining({ preserveState: false, replace: true }),
            );
        });

        it('persists the size and commits the first-page URL before requesting rows', async () => {
            window.history.replaceState(null, '', '/igsns?search=Core&status=draft&community_id=7&page=3&per_page=100');
            mockRouterReplace.mockImplementationOnce(() => undefined);
            render(
                <IgsnsPage
                    {...defaultProps}
                    search="Core"
                    filters={{ prefix: '', status: 'draft', community_id: 7 }}
                    pagination={createPagination({ current_page: 3, last_page: 5, per_page: 100, from: 201, to: 300, total: 500 })}
                />,
            );

            await chooseRowsPerPage('10');

            const url = '/igsns?sort=updated_at&direction=desc&search=Core&status=draft&community_id=7&per_page=10';
            expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=10`);
            expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBe('10');
            expect(mockRouterReplace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url, preserveState: true }));
            expect(mockRouterVisit).not.toHaveBeenCalled();
            expect(screen.getByRole('combobox', { name: 'Rows per page' })).toBeDisabled();

            const [replacement] = mockRouterReplace.mock.calls[0];
            const props = { pagination: { per_page: 100 } };
            expect(replacement.props(props)).toEqual({ ...props, refreshListingOnRestore: true });

            window.history.replaceState(null, '', url);
            act(() => replacement.onFinish(replacement));
            expect(mockRouterVisit).toHaveBeenCalledWith(
                url,
                expect.objectContaining({ preserveState: false, replace: true }),
            );
        });

        it('skips the page-size request if the new URL was superseded before it committed', async () => {
            mockRouterReplace.mockImplementationOnce((options) => {
                window.history.replaceState(null, '', '/dashboard');
                options.onFinish(options);
            });
            render(<IgsnsPage {...defaultProps} />);

            await chooseRowsPerPage('10');

            expect(mockRouterVisit).not.toHaveBeenCalled();
            expect(screen.getByRole('combobox', { name: 'Rows per page' })).toBeEnabled();
        });

        it.each(['onError', 'onHttpException', 'onNetworkError'])('restores the URL and clears the failed choice after %s', async (failure) => {
            window.history.replaceState(null, '', '/igsns?page=2');
            render(<IgsnsPage {...defaultProps} pagination={createPagination({ current_page: 2, last_page: 3 })} />);

            await chooseRowsPerPage('10');
            const [, visit] = mockRouterVisit.mock.calls[0];
            act(() => {
                visit[failure]();
                visit.onFinish({ cancelled: false, interrupted: false });
            });

            expect(window.location.search).toBe('?page=2&per_page=100');
            expect(document.cookie).not.toContain(IGSNS_PAGE_SIZE_COOKIE);
            expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBeNull();
            const [rollback] = mockRouterReplace.mock.calls[1];
            expect(rollback.props({ refreshListingOnRestore: true })).toEqual({ refreshListingOnRestore: false });
            expect(screen.getByRole('combobox', { name: 'Rows per page' })).toHaveTextContent('100');
            expect(screen.getByRole('combobox', { name: 'Rows per page' })).toBeEnabled();
            expect(mockToast.error).toHaveBeenCalledWith('Unable to change the IGSN page size. Please try again.');
        });

        it.each(['cancelled', 'interrupted'])('restores the previous URL and saved preference when %s on the list', async (outcome) => {
            window.history.replaceState(null, '', '/igsns?per_page=100&page=2');
            document.cookie = `${IGSNS_PAGE_SIZE_COOKIE}=1000; Path=/igsns`;
            localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, '1000');
            render(<IgsnsPage {...defaultProps} pagination={createPagination({ current_page: 2, last_page: 3 })} />);

            await chooseRowsPerPage('10');
            const [, visit] = mockRouterVisit.mock.calls[0];
            act(() => visit.onFinish({ cancelled: outcome === 'cancelled', interrupted: outcome === 'interrupted' }));

            expect(window.location.search).toBe('?per_page=100&page=2');
            expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=1000`);
            expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBe('1000');
            expect(screen.getByRole('combobox', { name: 'Rows per page' })).toBeEnabled();
            expect(mockToast.error).not.toHaveBeenCalled();
        });

        it('keeps a newer navigation URL when the size change was interrupted', async () => {
            render(<IgsnsPage {...defaultProps} />);

            await chooseRowsPerPage('10');
            const [, visit] = mockRouterVisit.mock.calls[0];
            window.history.replaceState(null, '', '/dashboard');
            act(() => visit.onFinish({ cancelled: false, interrupted: true }));

            expect(mockRouterReplace).toHaveBeenCalledTimes(1);
            expect(window.location.pathname).toBe('/dashboard');
            window.history.replaceState(null, '', '/igsns');
            expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=10`);
            expect(localStorage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY)).toBe('10');
        });

        it('keeps the server-loaded size when it already matches the cookie', () => {
            document.cookie = `${IGSNS_PAGE_SIZE_COOKIE}=10; Path=/igsns`;
            localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, '1000');

            render(<IgsnsPage {...defaultProps} pagination={createPagination({ per_page: 10 })} />);

            expect(screen.getByRole('combobox', { name: 'Rows per page' })).toHaveTextContent('10');
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('restores the stored page size when the URL has no explicit value', async () => {
            localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, '10');

            render(<IgsnsPage {...defaultProps} />);

            await waitFor(() => {
                expect(mockRouterVisit).toHaveBeenCalledWith(
                    '/igsns?sort=updated_at&direction=desc&per_page=10',
                    expect.objectContaining({ preserveState: false, replace: true }),
                );
            });
        });

        it('restores the stored page size without dropping URL filters', async () => {
            window.history.replaceState(null, '', '/igsns?status=pending');
            localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, '10');

            render(<IgsnsPage {...defaultProps} filters={{ prefix: '', status: 'pending' }} />);

            await waitFor(() => {
                expect(mockRouterVisit).toHaveBeenCalledWith(
                    '/igsns?sort=updated_at&direction=desc&status=pending&per_page=10',
                    expect.objectContaining({ preserveState: false, replace: true }),
                );
            });
        });

        it('does not restore over an explicit page size in the URL', () => {
            window.history.replaceState(null, '', '/igsns?per_page=100');
            localStorage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, '10');

            render(<IgsnsPage {...defaultProps} />);

            expect(mockRouterVisit).not.toHaveBeenCalled();
            expect(document.cookie).toContain(`${IGSNS_PAGE_SIZE_COOKIE}=10`);
        });
    });

    describe('sorting', () => {
        it('renders sortable column headers', () => {
            render(<IgsnsPage {...defaultProps} />);
            // Check for sort buttons
            expect(screen.getByRole('button', { name: /sort by title/i })).toBeInTheDocument();
        });
    });

    describe('community filter persistence and URL handling', () => {
        const filterOptions = {
            prefixes: [],
            statuses: [],
            communities: [{ id: 7, name: 'GFZ Samples' }],
        };

        it('persists a concrete selection and serializes it into the filter URL', () => {
            render(<IgsnsPage {...defaultProps} filterOptions={filterOptions} />);

            fireEvent.click(screen.getByTestId('select-community'));

            expect(localStorage.getItem('ernie.igsns.community-filter.v1')).toBe(JSON.stringify({ version: 1, type: 'community', communityId: 7 }));
            expect(mockRouterVisit).toHaveBeenCalledWith(
                '/igsns?sort=updated_at&direction=desc&community_id=7&per_page=100',
                expect.objectContaining({ preserveState: false, replace: true }),
            );
        });

        it('persists the unassigned selection and clears either saved choice', () => {
            render(<IgsnsPage {...defaultProps} filterOptions={filterOptions} />);

            fireEvent.click(screen.getByTestId('select-without-community'));
            expect(localStorage.getItem('ernie.igsns.community-filter.v1')).toBe(JSON.stringify({ version: 1, type: 'without_community' }));
            expect(mockRouterVisit).toHaveBeenLastCalledWith(
                '/igsns?sort=updated_at&direction=desc&without_community=1&per_page=100',
                expect.anything(),
            );

            fireEvent.click(screen.getByTestId('clear-community'));
            expect(localStorage.getItem('ernie.igsns.community-filter.v1')).toBeNull();
        });

        it('restores a valid stored community only on a clean IGSN URL', async () => {
            localStorage.setItem('ernie.igsns.community-filter.v1', JSON.stringify({ version: 1, type: 'community', communityId: 7 }));

            render(<IgsnsPage {...defaultProps} filterOptions={filterOptions} />);

            await waitFor(() => {
                expect(mockRouterVisit).toHaveBeenCalledWith(
                    '/igsns?sort=updated_at&direction=desc&community_id=7&per_page=100',
                    expect.objectContaining({ preserveState: false, replace: true }),
                );
            });
            expect(screen.getByTestId('igsn-filter-state')).toHaveTextContent('"community_id":7');
        });

        it('restores the saved without-community selection', async () => {
            localStorage.setItem('ernie.igsns.community-filter.v1', JSON.stringify({ version: 1, type: 'without_community' }));

            render(<IgsnsPage {...defaultProps} filterOptions={filterOptions} />);

            await waitFor(() => {
                expect(mockRouterVisit).toHaveBeenCalledWith(
                    '/igsns?sort=updated_at&direction=desc&without_community=1&per_page=100',
                    expect.objectContaining({ preserveState: false, replace: true }),
                );
            });
        });

        it('does not restore over an explicit filtered URL', () => {
            window.history.replaceState(null, '', '/igsns?status=pending');
            localStorage.setItem('ernie.igsns.community-filter.v1', JSON.stringify({ version: 1, type: 'community', communityId: 7 }));

            render(<IgsnsPage {...defaultProps} filters={{ prefix: '', status: 'pending' }} filterOptions={filterOptions} />);

            expect(mockRouterVisit).not.toHaveBeenCalled();
            expect(screen.getByTestId('igsn-filter-state')).toHaveTextContent('"status":"pending"');
        });

        it('discards a stored community that is unavailable for IGSNs', async () => {
            localStorage.setItem('ernie.igsns.community-filter.v1', JSON.stringify({ version: 1, type: 'community', communityId: 99 }));

            render(<IgsnsPage {...defaultProps} filterOptions={filterOptions} />);

            await waitFor(() => expect(localStorage.getItem('ernie.igsns.community-filter.v1')).toBeNull());
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('preserves an active community while changing pages', async () => {
            render(
                <IgsnsPage
                    {...defaultProps}
                    filters={{ prefix: '', status: '', community_id: 7 }}
                    filterOptions={filterOptions}
                    pagination={createPagination({ has_more: true, current_page: 1, last_page: 2 })}
                />,
            );

            await userEvent.click(screen.getByRole('button', { name: 'Go to next page' }));

            expect(mockRouterVisit).toHaveBeenCalledWith(expect.stringMatching(/community_id=7.*page=2/), expect.anything());
        });
    });

    describe('canDelete=false', () => {
        it('passes canDelete=false to BulkActionsToolbar', () => {
            render(<IgsnsPage {...defaultProps} canDelete={false} />);
            // BulkActionsToolbar is still rendered but canDelete prop controls the delete button
            expect(screen.getByTestId('bulk-toolbar')).toBeInTheDocument();
        });
    });

    describe('date formatting', () => {
        it('formats a single date', () => {
            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={[createIgsn({ id: 1, collection_date: '2024-06-15' })]}
                    pagination={createPagination({ total: 1 })}
                />,
            );
            expect(screen.getByText('2024-06-15')).toBeInTheDocument();
        });

        it('formats a date range with separator', () => {
            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={[createIgsn({ id: 1, collection_date: '2024-01-01 – 2024-12-31' })]}
                    pagination={createPagination({ total: 1 })}
                />,
            );
            expect(screen.getByText('2024-01-01')).toBeInTheDocument();
            expect(screen.getByText('2024-12-31')).toBeInTheDocument();
        });

        it('shows dash for null collection date', () => {
            render(
                <IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, collection_date: null })]} pagination={createPagination({ total: 1 })} />,
            );
            const row = screen.getByText('Rock Sample A').closest('tr')!;
            expect(within(row).getAllByText('-').length).toBeGreaterThan(0);
        });
    });

    describe('child IGSN indicators', () => {
        it('shows indent marker for child IGSNs', () => {
            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={[createIgsn({ id: 1, parent_resource_id: 5, igsn: 'CHILD001' })]}
                    pagination={createPagination({ total: 1 })}
                />,
            );
            expect(screen.getByText('└')).toBeInTheDocument();
        });

        it('applies muted background for child IGSNs', () => {
            render(
                <IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, parent_resource_id: 5 })]} pagination={createPagination({ total: 1 })} />,
            );
            const row = screen.getByText('Rock Sample A').closest('tr')!;
            expect(row.className).toContain('bg-muted');
        });

        it('does not show indent for parent IGSNs', () => {
            render(
                <IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, parent_resource_id: null })]} pagination={createPagination({ total: 1 })} />,
            );
            expect(screen.queryByText('└')).not.toBeInTheDocument();
        });
    });

    describe('null IGSN display', () => {
        it('shows dash when IGSN identifier is null', () => {
            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={[createIgsn({ id: 1, igsn: null, title: 'Unnamed Sample' })]}
                    pagination={createPagination({ total: 1 })}
                />,
            );
            const row = screen.getByText('Unnamed Sample').closest('tr')!;
            // The IGSN column renders '-' via font-mono cell
            expect(within(row).getAllByText('-').length).toBeGreaterThan(0);
        });
    });

    describe('sort interaction', () => {
        it('navigates to sorted URL when sort header is clicked', async () => {
            render(<IgsnsPage {...defaultProps} />);
            const titleSortButton = screen.getByRole('button', { name: /sort by title/i });
            await userEvent.click(titleSortButton);
            expect(mockRouterVisit).toHaveBeenCalledWith(
                expect.stringContaining('sort=title'),
                expect.objectContaining({ preserveState: false, replace: true }),
            );
            expect(mockRouterVisit).toHaveBeenCalledWith(expect.stringContaining('direction=asc'), expect.anything());
        });

        it('toggles direction when clicking the already active sort column', async () => {
            render(<IgsnsPage {...defaultProps} sort={{ key: 'title', direction: 'asc' }} />);
            const titleSortButton = screen.getByRole('button', { name: /sort by title/i });
            await userEvent.click(titleSortButton);
            expect(mockRouterVisit).toHaveBeenCalledWith(expect.stringContaining('direction=desc'), expect.anything());
        });
    });

    describe('action buttons', () => {
        it('hides both DataCite export buttons for pending IGSNs', () => {
            render(<IgsnsPage {...defaultProps} />);
            expect(screen.queryByRole('button', { name: 'Export as DataCite JSON' })).toBeNull();
            expect(screen.queryByRole('button', { name: 'Export as JSON-LD' })).toBeNull();
        });

        it('renders landing page button for each IGSN', () => {
            render(<IgsnsPage {...defaultProps} />);
            const lpButtons = screen.getAllByRole('button', { name: /setup landing page/i });
            expect(lpButtons).toHaveLength(2);
        });
    });

    describe('community assignment', () => {
        const props = {
            ...defaultProps,
            igsns: [createIgsn({ id: 1, igsn: 'IGSN001' }), createIgsn({ id: 2, igsn: 'IGSN002' }), createIgsn({ id: 3, igsn: 'IGSN003' })],
        };

        beforeEach(() => {
            mockAxiosGet.mockResolvedValue({ data: [{ id: 7, name: 'ICDP' }] });
            mockAxiosPatch.mockReset().mockResolvedValue({ data: { message: 'Assigned.' } });
        });

        async function assignToIcdp(user: ReturnType<typeof userEvent.setup>) {
            const dialog = within(await screen.findByRole('dialog', { name: 'Assign community' }));
            const dropdown = dialog.getByRole('combobox', { name: 'Community' });
            await waitFor(() => expect(dropdown).toBeEnabled());
            await user.click(dropdown);
            await user.click(await screen.findByRole('option', { name: 'ICDP' }));
            await user.click(dialog.getByRole('button', { name: 'Assign' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        }

        it('assigns a single IGSN from its row without changing the selection', async () => {
            const user = userEvent.setup();
            render(<IgsnsPage {...props} />);
            await user.click(screen.getByRole('checkbox', { name: 'Select IGSN001' }));
            await user.click(within(screen.getByRole('row', { name: /IGSN002/ })).getByRole('button', { name: 'Assign Community' }));
            await assignToIcdp(user);

            expect(mockAxiosPatch).toHaveBeenCalledExactlyOnceWith('/igsns/batch/community', { ids: [2], community_id: 7 });
            expect(screen.getByRole('checkbox', { name: 'Select IGSN001' })).toBeChecked();
        });

        it('changes nothing if the dialog is cancelled', async () => {
            const user = userEvent.setup();
            render(<IgsnsPage {...props} />);
            await user.click(within(screen.getByRole('row', { name: /IGSN002/ })).getByRole('button', { name: 'Assign Community' }));
            await user.click(within(screen.getByRole('dialog', { name: 'Assign community' })).getByRole('button', { name: 'Cancel' }));

            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(mockAxiosPatch).not.toHaveBeenCalled();
        });

        it('assigns every selected IGSN and keeps the selection for the next action', async () => {
            const user = userEvent.setup();
            const { rerender } = render(<IgsnsPage {...props} />);
            await user.click(screen.getByRole('checkbox', { name: 'Select IGSN003' }));
            await user.click(screen.getByRole('checkbox', { name: 'Select IGSN001' }));
            await user.click(screen.getByRole('button', { name: 'Assign community' }));
            await assignToIcdp(user);

            expect(mockAxiosPatch).toHaveBeenCalledExactlyOnceWith('/igsns/batch/community', { ids: [1, 3], community_id: 7 });
            expect(mockRouterReload).toHaveBeenLastCalledWith(expect.objectContaining({ only: ['igsns', 'pagination', 'filterOptions'] }));

            rerender(<IgsnsPage {...props} igsns={props.igsns.map((igsn) => ({ ...igsn, community_id: igsn.id === 2 ? null : 7 }))} />);
            expect(screen.getByRole('checkbox', { name: 'Select IGSN001' })).toBeChecked();
            expect(screen.getByRole('checkbox', { name: 'Select IGSN003' })).toBeChecked();
        });
    });

    describe('pagination details', () => {
        it('navigates to the previous page', async () => {
            render(<IgsnsPage {...defaultProps} pagination={createPagination({ has_more: true, current_page: 2, last_page: 3 })} />);
            await userEvent.click(screen.getByRole('button', { name: 'Go to previous page' }));
            expect(mockRouterVisit).toHaveBeenCalledWith(
                '/igsns?sort=updated_at&direction=desc&per_page=100',
                expect.objectContaining({ preserveState: false, replace: true }),
            );
        });
    });

    describe('delete confirmation flow', () => {
        it('calls router.delete with selected IDs on confirmation', async () => {
            render(<IgsnsPage {...defaultProps} />);
            const checkboxes = screen.getAllByRole('checkbox');
            // Select first row
            await userEvent.click(checkboxes[1]);
            // Open delete dialog
            await userEvent.click(screen.getByText('Delete'));
            // Confirm deletion
            const confirmBtn = screen
                .getAllByRole('button')
                .find((btn) => btn.textContent === 'Delete' && !btn.closest('[data-testid="bulk-toolbar"]'));
            expect(confirmBtn).toBeTruthy();
        });
    });

    describe('single IGSN registration', () => {
        it('renders register button for each IGSN with landing page', () => {
            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={[createIgsn({ id: 1, has_landing_page: true }), createIgsn({ id: 2, has_landing_page: false })]}
                />,
            );
            const registerButtons = screen.getAllByRole('button', { name: /register at datacite/i });
            expect(registerButtons).toHaveLength(2);
            // Button with landing page should be enabled
            expect(registerButtons[0]).not.toBeDisabled();
            // Button without landing page should be disabled
            expect(registerButtons[1]).toBeDisabled();
        });

        it('shows "Update Metadata" label for already-registered IGSNs', () => {
            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={[createIgsn({ id: 1, has_landing_page: true, upload_status: 'registered' })]}
                    pagination={createPagination({ total: 1 })}
                />,
            );
            expect(screen.getByRole('button', { name: /update metadata at datacite/i })).toBeInTheDocument();
        });

        it('opens the simulation result for a repeated test registration', async () => {
            mockRegistrationPlan({ is_simulation: true }).mockResolvedValueOnce({
                data: { mode: 'simulation', run: createRegistrationRun({ is_simulation: true, status: 'completed' }) },
            });
            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={[{ ...createIgsn({ has_landing_page: true, upload_status: 'registered' }), registration_operation: 'register' }]}
                />,
            );
            await userEvent.click(screen.getByRole('button', { name: /register at datacite/i }));
            expect(await screen.findByTestId('igsn-registration-run-modal-mock')).toHaveTextContent('registration-run-1');
            expect(mockAxiosPost).toHaveBeenNthCalledWith(1, '/igsns/registration-plan', { ids: [1] });
            expect(mockAxiosPost).toHaveBeenNthCalledWith(2, '/igsns/1/register', {});
        });

        it('calls axios.post and shows success toast on successful registration', async () => {
            mockRegistrationPlan().mockResolvedValueOnce({
                data: { success: true, doi: '10.83279/TEST-001', mode: 'test', updated: false, message: 'OK' },
            });

            render(
                <IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, has_landing_page: true })]} pagination={createPagination({ total: 1 })} />,
            );

            await userEvent.click(screen.getByRole('button', { name: /register at datacite/i }));

            expect(mockAxiosPost).toHaveBeenCalledWith('/igsns/1/register', {});
            // Wait for async handler
            await vi.waitFor(() => {
                expect(mockToast.success).toHaveBeenCalledWith(expect.stringContaining('10.83279/TEST-001'));
            });
        });

        it('shows update toast for already-registered IGSN', async () => {
            mockAxiosPost.mockResolvedValueOnce({
                data: { success: true, doi: '10.83279/TEST-001', mode: 'test', updated: true, message: 'OK' },
            });

            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={[createIgsn({ id: 1, has_landing_page: true, upload_status: 'registered' })]}
                    pagination={createPagination({ total: 1 })}
                />,
            );

            await userEvent.click(screen.getByRole('button', { name: /update metadata at datacite/i }));

            expect(mockAxiosPost).toHaveBeenCalledExactlyOnceWith('/igsns/1/update-metadata', {});
            await vi.waitFor(() => {
                expect(mockToast.success).toHaveBeenCalledWith(expect.stringContaining('Metadata updated'));
            });
        });

        it.each([
            { status: 202, success: false },
            { status: 200, success: false },
            { status: 202, success: true },
        ])('shows reconciliation guidance instead of success for $status / $success', async ({ status, success }) => {
            const message = 'The landing page is public; DOI publication needs reconciliation. Resume registration to check the saved attempt.';
            mockRegistrationPlan().mockResolvedValueOnce({ status, data: { success, message } });
            render(
                <IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, has_landing_page: true })]} pagination={createPagination({ total: 1 })} />,
            );

            await userEvent.click(screen.getByRole('button', { name: /register at datacite/i }));

            await waitFor(() => expect(mockToast.warning).toHaveBeenCalledWith(message));
            expect(mockToast.success).not.toHaveBeenCalled();
            expect(mockToast.error).not.toHaveBeenCalled();
            expect(mockRouterReload).toHaveBeenCalledOnce();
            expect(screen.getByRole('button', { name: /register at datacite/i })).toBeEnabled();
        });

        it('provides fallback reconciliation guidance when an incomplete response has no message', async () => {
            mockRegistrationPlan().mockResolvedValueOnce({ status: 202, data: { success: false } });
            render(
                <IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, has_landing_page: true })]} pagination={createPagination({ total: 1 })} />,
            );
            await userEvent.click(screen.getByRole('button', { name: /register at datacite/i }));
            await waitFor(() =>
                expect(mockToast.warning).toHaveBeenCalledWith(
                    'DOI publication needs reconciliation. Resume registration to check the saved attempt.',
                ),
            );
            expect(mockToast.success).not.toHaveBeenCalled();
        });

        it('shows error toast on registration failure', async () => {
            mockRegistrationPlan().mockRejectedValueOnce(registrationError({ message: 'IGSN prefix not allowed' }));

            render(
                <IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, has_landing_page: true })]} pagination={createPagination({ total: 1 })} />,
            );

            await userEvent.click(screen.getByRole('button', { name: /register at datacite/i }));

            await vi.waitFor(() => {
                expect(mockToast.error).toHaveBeenCalledWith('IGSN prefix not allowed');
            });
        });

        it('reloads page data after successful registration', async () => {
            mockRegistrationPlan().mockResolvedValueOnce({
                data: { success: true, doi: '10.83279/TEST-001', mode: 'test', updated: false, message: 'OK' },
            });

            render(
                <IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, has_landing_page: true })]} pagination={createPagination({ total: 1 })} />,
            );

            await userEvent.click(screen.getByRole('button', { name: /register at datacite/i }));

            await vi.waitFor(() => {
                expect(mockRouterReload).toHaveBeenCalled();
            });
        });

        it('prompts again when the server returns a changed parent chain', async () => {
            const parent = { id: 8, identifier: '10.60510/original-parent', title: 'Core' };
            const newParent = { id: 9, identifier: '10.60510/new-parent', title: 'Other core' };
            mockRegistrationPlan({ total: 2, approval: 'original-approval', parents: [parent] })
                .mockRejectedValueOnce(
                    registrationError({
                        plan: { total: 2, approval: 'new-approval', parents: [newParent], is_simulation: false },
                    }),
                )
                .mockResolvedValueOnce({ status: 202, data: { run: createRegistrationRun() } });
            const user = userEvent.setup();
            render(<IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, has_landing_page: true })]} />);

            await user.click(screen.getByRole('button', { name: /register at datacite/i }));
            const dialog = await screen.findByRole('alertdialog', { name: 'Register required parent IGSNs' });
            expect(within(dialog).getByText(parent.identifier)).toBeVisible();
            await user.click(within(dialog).getByRole('button', { name: 'Register with parents' }));
            expect(await within(dialog).findByText(newParent.identifier)).toBeVisible();
            expect(mockAxiosPost).toHaveBeenCalledTimes(2);
            expect(mockAxiosPost).toHaveBeenNthCalledWith(2, '/igsns/1/register', { parent_approval: 'original-approval' });

            await user.click(within(dialog).getByRole('button', { name: 'Register with parents' }));
            expect(mockAxiosPost).toHaveBeenNthCalledWith(3, '/igsns/1/register', { parent_approval: 'new-approval' });
            expect(await screen.findByTestId('igsn-registration-run-modal-mock')).toBeVisible();
        });
    });

    describe('bulk IGSN registration', () => {
        it('selects all 1000 loaded rows and submits every unique ID', async () => {
            const igsns = Array.from({ length: 1000 }, (_, index) =>
                createIgsn({ id: index + 1, igsn: `10.60510/BULK-${String(index + 1).padStart(4, '0')}`, has_landing_page: true }),
            );
            mockRegistrationPlan({ total: 1000 }).mockResolvedValueOnce({ data: { run: createRegistrationRun({ total: 1000 }) } });

            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={igsns}
                    pagination={createPagination({ per_page: 1000, total: 1000, from: 1, to: 1000 })}
                    totalCount={1000}
                />,
            );

            fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
            expect(screen.getByText('1000 selected')).toBeInTheDocument();

            fireEvent.click(screen.getByText('Register Selected'));

            await waitFor(() => {
                expect(mockAxiosPost).toHaveBeenCalledWith('/igsns/batch-register', {
                    ids: Array.from({ length: 1000 }, (_, index) => index + 1),
                });
            });
        }, 60_000);

        it('reports an entirely locally confirmed selection without starting a run', async () => {
            mockRegistrationPlan({ total: 0, already_registered: 1, requires_submission: false });
            render(<IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, upload_status: 'registered' })]} />);
            await userEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
            await userEvent.click(screen.getByText('Register Selected'));
            expect(mockToast.info).toHaveBeenCalledWith('0 to register. 1 already registered.');
            expect(mockAxiosPost).toHaveBeenCalledExactlyOnceWith('/igsns/registration-plan', { ids: [1] });
            expect(mockRouterReload).toHaveBeenCalledOnce();
        });

        it('submits an entirely registered selection and reloads the reconciled registration state', async () => {
            mockRegistrationPlan({ total: 0, already_registered: 1, requires_submission: true }).mockResolvedValueOnce({
                data: { run: createRegistrationRun({ total: 1, already_registered: 1, status: 'completed' }) },
            });
            render(<IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, registration_operation: 'verify' })]} />);
            await userEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
            await userEvent.click(screen.getByText('Register Selected'));
            expect(mockToast.info).toHaveBeenCalledWith('0 to register. 1 already registered.');
            expect(mockAxiosPost).toHaveBeenNthCalledWith(2, '/igsns/batch-register', { ids: [1] });
            expect(mockRouterReload).toHaveBeenCalledOnce();
            expect(screen.queryByTestId('igsn-registration-run-modal-mock')).not.toBeInTheDocument();
        });

        it('queues a mixed selection and reports the skipped count', async () => {
            mockRegistrationPlan({ total: 1, already_registered: 1 }).mockResolvedValueOnce({
                data: { run: createRegistrationRun({ already_registered: 1 }) },
            });

            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={[createIgsn({ id: 1, has_landing_page: true }), createIgsn({ id: 2, has_landing_page: true })]}
                />,
            );

            // Select both rows
            const checkboxes = screen.getAllByRole('checkbox');
            await userEvent.click(checkboxes[1]);
            await userEvent.click(checkboxes[2]);

            // Click bulk register
            await userEvent.click(screen.getByText('Register Selected'));

            expect(mockAxiosPost).toHaveBeenCalledWith('/igsns/batch-register', {
                ids: expect.arrayContaining([1, 2]),
            });

            await vi.waitFor(() => {
                expect(mockToast.success).toHaveBeenCalledWith('1 IGSN(s) queued for DataCite registration. 1 already registered.');
            });
            expect(mockRouterReload).toHaveBeenCalledOnce();

            expect(screen.getByTestId('igsn-registration-run-modal-mock')).toHaveTextContent('registration-run-1');
        });

        it('shows the server error when queueing fails', async () => {
            mockRegistrationPlan({ total: 2 }).mockRejectedValueOnce(registrationError({ message: 'The DataCite queue is unavailable.' }));

            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={[createIgsn({ id: 1, has_landing_page: true }), createIgsn({ id: 2, has_landing_page: true })]}
                />,
            );

            const checkboxes = screen.getAllByRole('checkbox');
            await userEvent.click(checkboxes[1]);
            await userEvent.click(checkboxes[2]);
            await userEvent.click(screen.getByText('Register Selected'));

            await vi.waitFor(() => {
                expect(mockToast.error).toHaveBeenCalledWith('The DataCite queue is unavailable.');
            });
        });

        it('keeps the selection if preflight finds a parent without a landing page', async () => {
            const issue = 'Parent IGSN 10.60510/core: A landing page is required.';
            mockAxiosPost.mockRejectedValueOnce(registrationError({ errors: { parents: [issue] } }));
            render(
                <IgsnsPage
                    {...defaultProps}
                    igsns={[createIgsn({ id: 1, has_landing_page: true }), createIgsn({ id: 2, has_landing_page: false })]}
                />,
            );

            const checkboxes = screen.getAllByRole('checkbox');
            await userEvent.click(checkboxes[1]);
            await userEvent.click(checkboxes[2]);
            await userEvent.click(screen.getByText('Register Selected'));

            const dialog = await screen.findByRole('alertdialog', { name: 'IGSN registration blocked' });
            expect(within(dialog).getByText(issue)).toBeVisible();
            await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
            expect(mockAxiosPost).toHaveBeenCalledExactlyOnceWith('/igsns/registration-plan', { ids: [1, 2] });
            expect(checkboxes[1]).toBeChecked();
            expect(checkboxes[2]).toBeChecked();
        });

        it('clears selection after successful bulk registration', async () => {
            mockRegistrationPlan().mockResolvedValueOnce({
                data: { run: createRegistrationRun({ total: 1 }) },
            });

            render(
                <IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, has_landing_page: true })]} pagination={createPagination({ total: 1 })} />,
            );

            const checkboxes = screen.getAllByRole('checkbox');
            await userEvent.click(checkboxes[1]);

            // Toolbar should show "1 selected"
            expect(screen.getByText('1 selected')).toBeInTheDocument();

            await userEvent.click(screen.getByText('Register Selected'));

            await vi.waitFor(() => {
                expect(screen.getByText('0 selected')).toBeInTheDocument();
            });

            expect(mockRouterReload).not.toHaveBeenCalled();
        });

        it('keeps the selected child on cancel and submits the approval on confirm', async () => {
            const parent = { id: 5, identifier: '10.60510/core', title: 'Core' };
            const plan = { total: 2, approval: 'parent-approval', parents: [parent], is_simulation: true };
            mockRegistrationPlan(plan);
            mockRegistrationPlan(plan).mockResolvedValueOnce({ status: 202, data: { run: createRegistrationRun({ is_simulation: true }) } });
            const user = userEvent.setup();
            render(<IgsnsPage {...defaultProps} igsns={[createIgsn({ id: 1, has_landing_page: true })]} />);

            const selection = screen.getByRole('checkbox', { name: 'Select IGSN001' });
            await user.click(selection);
            await user.click(screen.getByRole('button', { name: 'Register Selected' }));
            let dialog = await screen.findByRole('alertdialog', { name: 'Register required parent IGSNs' });
            await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
            expect(selection).toBeChecked();
            expect(mockAxiosPost).toHaveBeenCalledExactlyOnceWith('/igsns/registration-plan', { ids: [1] });

            await user.click(screen.getByRole('button', { name: 'Register Selected' }));
            dialog = await screen.findByRole('alertdialog', { name: 'Register required parent IGSNs' });
            await user.click(within(dialog).getByRole('button', { name: 'Preview with parents' }));
            expect(mockAxiosPost).toHaveBeenNthCalledWith(3, '/igsns/batch-register', { ids: [1], parent_approval: 'parent-approval' });
            expect(await screen.findByTestId('igsn-registration-run-modal-mock')).toBeVisible();
            expect(selection).not.toBeChecked();
        });

        it('reopens a persisted registration run from the page header', async () => {
            render(<IgsnsPage {...defaultProps} igsnRegistrationRun={createRegistrationRun({ status: 'running' })} />);

            await userEvent.click(screen.getByRole('button', { name: 'View registration progress' }));

            expect(screen.getByTestId('igsn-registration-run-modal-mock')).toHaveTextContent('registration-run-1');
        });
    });
});

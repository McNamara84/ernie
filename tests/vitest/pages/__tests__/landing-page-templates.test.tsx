import '@testing-library/jest-dom/vitest';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_FIELD_LAYOUT, moveField } from '@/pages/LandingPages/lib/igsn-fields';
import {
    IGSN_HIDDEN_SECTIONS,
    IGSN_LEFT_COLUMN_SECTIONS,
    IGSN_RIGHT_COLUMN_SECTIONS,
    RESOURCE_SECTIONS,
} from '@/pages/LandingPages/lib/section-catalog';
import type { LandingPageTemplateCommunity, LandingPageTemplateConfig, LandingPageTypeOption } from '@/types/landing-page';

const defaultRightOrder: LandingPageTemplateConfig['right_column_order'] = [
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
    'usage',
];

const locationFirstRightOrder: LandingPageTemplateConfig['right_column_order'] = [
    'location',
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
    'usage',
];

const legacyLocationFirstRightOrder = ['location', 'descriptions', 'keywords'] as unknown as LandingPageTemplateConfig['right_column_order'];

const middleLocationRightOrder = ['abstract', 'location', 'methods'] as unknown as LandingPageTemplateConfig['right_column_order'];

const dirtyRightOrder = ['unknown', 'abstract', 'abstract', 'location'] as unknown as LandingPageTemplateConfig['right_column_order'];

const expandedLegacyLocationFirstOrder = [
    'location',
    'abstract',
    'methods',
    'technical_info',
    'series_information',
    'table_of_contents',
    'other',
    'keywords',
    'creators',
    'contributors',
    'funders',
    'metadata_download',
    'usage',
];

// ─── Mocks ───────────────────────────────────────────────────────────────────

const routerMock = vi.hoisted(() => ({ reload: vi.fn() }));

const dndContextMock = vi.hoisted(() => ({
    overColumn: null as string | null,
    handlers: [] as Array<(event: { active: { id: string }; over: { id: string } | null }) => void>,
    startHandlers: [] as Array<(event: { active: { id: string } }) => void>,
    overHandlers: [] as Array<(event: { active: { id: string }; over: { id: string } | null }) => void>,
}));

vi.mock('axios', () => {
    const get = vi.fn();
    const post = vi.fn();
    const put = vi.fn();
    const deleteMethod = vi.fn();
    const isCancel = vi.fn(() => false);
    const isAxiosError = vi.fn((value: unknown): value is { isAxiosError: true } => {
        return typeof value === 'object' && value !== null && (value as { isAxiosError?: boolean }).isAxiosError === true;
    });
    return {
        default: { get, post, put, delete: deleteMethod, isAxiosError, isCancel },
        get,
        post,
        put,
        delete: deleteMethod,
        isAxiosError,
        isCancel,
    };
});

const mockedAxiosGet = axios.get as Mock;
const mockedAxiosPost = axios.post as Mock;
const mockedAxiosPut = axios.put as Mock;
const mockedAxiosDelete = axios.delete as Mock;

vi.mock('@inertiajs/react', () => ({
    Head: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    Link: ({ href, children, ...props }: { href: string; children?: React.ReactNode }) => (
        <a href={href} {...props}>
            {children}
        </a>
    ),
    router: routerMock,
    usePage: () => ({
        props: {
            auth: { user: { can_manage_landing_page_templates: true } },
            templates: mockTemplates,
            communities: mockCommunities,
            dateTypes: mockDateTypes,
            relationTypes: mockRelationTypes,
            logoUploadConstraints: mockLogoUploadConstraints,
        },
    }),
}));

vi.mock('@/layouts/app-layout', () => ({
    default: ({ children }: { children?: React.ReactNode }) => <div data-testid="app-layout">{children}</div>,
}));

vi.mock('sonner', () => ({
    toast: { success: vi.fn(), error: vi.fn() },
}));

// DnD mocks - simplify to avoid complex sensor setup
vi.mock('@dnd-kit/core', () => ({
    closestCenter: vi.fn(),
    DragOverlay: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    useDraggable: () => ({ setNodeRef: vi.fn(), attributes: {}, listeners: {} }),
    DndContext: ({
        children,
        onDragEnd,
        onDragStart,
        onDragOver,
    }: {
        children: React.ReactNode;
        onDragEnd: (event: { active: { id: string }; over: { id: string } | null }) => void;
        onDragStart?: (event: { active: { id: string } }) => void;
        onDragOver?: (event: { active: { id: string }; over: { id: string } | null }) => void;
    }) => {
        dndContextMock.handlers.push(onDragEnd);
        if (onDragStart) dndContextMock.startHandlers.push(onDragStart);
        if (onDragOver) dndContextMock.overHandlers.push(onDragOver);
        return <div data-testid="dnd-context">{children}</div>;
    },
    KeyboardSensor: vi.fn(),
    PointerSensor: vi.fn(),
    useSensor: vi.fn(),
    useSensors: vi.fn(() => []),
    useDroppable: vi.fn(({ id }: { id: string }) => ({ setNodeRef: vi.fn(), isOver: id === dndContextMock.overColumn })),
}));

vi.mock('@dnd-kit/sortable', () => ({
    arrayMove: vi.fn((arr: string[], from: number, to: number) => {
        const result = [...arr];
        const [item] = result.splice(from, 1);
        result.splice(to, 0, item);
        return result;
    }),
    SortableContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    sortableKeyboardCoordinates: vi.fn(),
    useSortable: vi.fn(() => ({
        attributes: {},
        listeners: {},
        setNodeRef: vi.fn(),
        transform: null,
        transition: null,
        isDragging: false,
    })),
    verticalListSortingStrategy: vi.fn(),
}));

vi.mock('@dnd-kit/utilities', () => ({
    CSS: { Transform: { toString: vi.fn(() => '') } },
}));

// ─── Test Data ───────────────────────────────────────────────────────────────

const defaultTemplate: LandingPageTemplateConfig = {
    id: 1,
    name: 'Templates Resources',
    slug: 'default_gfz',
    is_default: true,
    template_type: 'resource',
    logo_path: null,
    logo_filename: null,
    logo_url: null,
    right_column_order: defaultRightOrder,
    left_column_order: ['files', 'citation', 'dates', 'contact', 'related_work'],
    hidden_sections: [],
    creator_display_limit: 50,
    contributor_display_limit: 50,
    citation_author_display_limit: 50,
    excluded_date_type_ids: [],
    excluded_relation_type_ids: [],
    created_by: null,
    creator: null,
    landing_pages_count: 5,
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
};

const customTemplate: LandingPageTemplateConfig = {
    id: 2,
    name: 'Geophysics Template',
    slug: 'geophysics-template-abc123',
    is_default: false,
    template_type: 'resource',
    logo_path: 'landing-page-logos/geophysics/logo.png',
    logo_filename: 'logo.png',
    logo_url: 'http://localhost/storage/landing-page-logos/geophysics/logo.png',
    right_column_order: locationFirstRightOrder,
    left_column_order: ['contact', 'files', 'citation', 'dates', 'related_work'],
    hidden_sections: [],
    creator_display_limit: 25,
    contributor_display_limit: 75,
    citation_author_display_limit: 10,
    excluded_date_type_ids: [2],
    excluded_relation_type_ids: [12],
    created_by: 1,
    creator: { id: 1, name: 'Admin User' },
    landing_pages_count: 2,
    created_at: '2025-03-15T10:00:00Z',
    updated_at: '2025-03-15T10:00:00Z',
};

const customTemplateNoLogo: LandingPageTemplateConfig = {
    id: 3,
    name: 'Minimal Template',
    slug: 'minimal-template-xyz789',
    is_default: false,
    template_type: 'resource',
    logo_path: null,
    logo_filename: null,
    logo_url: null,
    right_column_order: defaultRightOrder,
    left_column_order: ['files', 'citation', 'dates', 'contact', 'related_work'],
    hidden_sections: [],
    creator_display_limit: 50,
    contributor_display_limit: 50,
    citation_author_display_limit: 50,
    excluded_date_type_ids: [],
    excluded_relation_type_ids: [],
    created_by: 1,
    creator: { id: 1, name: 'Admin User' },
    landing_pages_count: 0,
    created_at: '2025-04-01T00:00:00Z',
    updated_at: '2025-04-01T00:00:00Z',
};

const defaultIgsnTemplate: LandingPageTemplateConfig = {
    ...defaultTemplate,
    id: 4,
    name: 'Templates IGSN',
    slug: 'default_gfz_igsn',
    template_type: 'igsn',
    left_column_order: IGSN_LEFT_COLUMN_SECTIONS,
    right_column_order: IGSN_RIGHT_COLUMN_SECTIONS,
    hidden_sections: IGSN_HIDDEN_SECTIONS,
};

let mockTemplates: LandingPageTemplateConfig[] = [];
let mockCommunities: LandingPageTemplateCommunity[] = [];
let mockDateTypes: LandingPageTypeOption[] = [];
let mockRelationTypes: LandingPageTypeOption[] = [];
const mockLogoUploadConstraints = {
    minWidth: 1080,
    minHeight: 120,
    recommendedWidth: 1800,
    recommendedHeight: 200,
    maxWidth: 2700,
    maxHeight: 300,
    aspectRatio: '9:1',
    aspectRatioValue: 9,
    maxSizeKb: 2048,
    formats: ['PNG', 'JPG', 'JPEG', 'WebP'],
};

import LandingPageTemplatesPage from '@/pages/landing-page-templates';

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('LandingPageTemplatesPage', () => {
    beforeEach(() => {
        dndContextMock.overColumn = null;
        dndContextMock.handlers.length = 0;
        dndContextMock.startHandlers.length = 0;
        dndContextMock.overHandlers.length = 0;
        mockTemplates = [defaultTemplate, customTemplate, customTemplateNoLogo];
        mockCommunities = [];
        mockDateTypes = [
            { id: 1, name: 'Created', slug: 'Created', is_active: true },
            { id: 2, name: 'Available', slug: 'Available', is_active: false },
        ];
        mockRelationTypes = [
            { id: 11, name: 'Is Cited By', slug: 'IsCitedBy', is_active: true },
            { id: 12, name: 'Cites', slug: 'Cites', is_active: false },
        ];
        mockLogoUploadConstraints.maxSizeKb = 2048;
        // Usage as the server reports it: only the Geophysics Template (2 pages) is in use.
        mockedAxiosGet.mockImplementation((url: string) =>
            Promise.resolve({
                data: {
                    template_type: 'resource',
                    total: url === `/landing-pages/${customTemplate.id}/usage` ? 2 : 0,
                    limit: 50,
                    landing_pages: [],
                    communities: [],
                },
            }),
        );
    });

    describe('Clone editor', () => {
        const clone = { ...defaultIgsnTemplate, id: 5, is_default: false, name: 'Custom IGSN' };
        const button = (name: string) => screen.getByRole('button', { name });
        const tab = (name: string) => screen.getByRole('tab', { name });
        async function open(template: LandingPageTemplateConfig = clone) {
            mockTemplates = [template];
            mockedAxiosPut.mockResolvedValue({ data: { template } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);
            await user.click(button(template.is_default ? 'Limits' : 'Edit'));
            return user;
        }
        it.each([defaultTemplate, defaultIgsnTemplate])('keeps new settings off the $name copy', async (template) => {
            await open(template);
            expect(screen.queryByRole('tab')).not.toBeInTheDocument();
            expect(screen.queryByLabelText('Editor section')).not.toBeInTheDocument();
            await userEvent.click(button('Save Changes'));
            expect(mockedAxiosPut.mock.calls.at(-1)?.[1]).not.toHaveProperty('card_titles');
            expect(mockedAxiosPut.mock.calls.at(-1)?.[1]).not.toHaveProperty('igsn_field_layout');
        });
        it('allows independent conditional resource headings and saves an active input without IGSN data', async () => {
            const user = await open(customTemplate);
            expect(screen.queryByRole('tab', { name: 'Metadata fields' })).not.toBeInTheDocument();
            await user.click(tab('Cards & titles'));
            for (const name of ['Key Publication', 'Dataset Description', 'Data Request', 'Contributors']) {
                await user.click(button('Edit ' + name + ' title'));
                const input = screen.getByLabelText('Title for ' + name);
                fireEvent.change(input, { target: { value: '  New ' + name + '  ' } });
            }
            await user.click(button('Save Changes'));
            const saved = mockedAxiosPut.mock.calls.at(-1)?.[1];
            expect(saved.card_titles).toEqual({
                key_publication: 'New Key Publication',
                dataset_description: 'New Dataset Description',
                data_request: 'New Data Request',
                contributors: 'New Contributors',
            });
            expect(saved).not.toHaveProperty('igsn_field_layout');
        });
        it('preserves pending edits across tabs and saves Purpose third in Acquisition', async () => {
            const user = await open();
            await user.click(tab('Cards & titles'));
            expect(screen.queryByRole('button', { name: 'Edit Version Notice title' })).not.toBeInTheDocument();
            await user.click(button('Edit Repositories title'));
            await user.clear(screen.getByLabelText('Title for Repositories'));
            await user.keyboard('Sample storage{Enter}');
            await user.click(tab('Metadata fields'));
            await user.click(button('Move Purpose from General'));
            const destination = screen.getByRole('combobox', { name: 'Destination card' });
            expect(destination).toHaveValue('acquisition');
            expect(within(destination).queryByText('Drilling')).not.toBeInTheDocument();
            await user.selectOptions(screen.getByRole('combobox', { name: 'Position' }), '2');
            await user.click(button('Move field'));
            expect(screen.getByRole('status')).toHaveTextContent('Purpose moved to Acquisition, position 3');
            expect(within(screen.getByRole('list', { name: 'Fields in Acquisition' })).getAllByRole('listitem')[2]).toHaveTextContent('Purpose');
            await user.click(tab('Settings'));
            await user.click(button('Save Changes'));
            expect(mockedAxiosPut).toHaveBeenCalledWith(
                '/landing-pages/5',
                expect.objectContaining({
                    card_titles: { repositories: 'Sample storage' },
                    igsn_field_layout: moveField(DEFAULT_FIELD_LAYOUT, 'purpose', 'acquisition', 2, []),
                }),
            );
        });
        it('keeps the last field move and its announcement across tabs and undoes only that move', async () => {
            const user = await open();
            await user.click(tab('Metadata fields'));
            await user.click(button('Move Purpose from General'));
            await user.selectOptions(screen.getByRole('combobox', { name: 'Position' }), '2');
            await user.click(button('Move field'));

            await user.click(tab('Cards & titles'));
            expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
            await user.click(button('Edit Repositories title'));
            await user.clear(screen.getByLabelText('Title for Repositories'));
            await user.keyboard('Sample storage{Enter}');
            await user.click(tab('Metadata fields'));

            const status = screen.getByRole('status', { name: 'Field changes' });
            expect(status).toHaveTextContent('Purpose moved to Acquisition, position 3');
            await user.click(button('Undo'));
            expect(status).toHaveTextContent('Last change undone.');
            expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
            expect(within(screen.getByRole('list', { name: 'Fields in General' })).getAllByRole('listitem')[8]).toHaveTextContent('Purpose');
            await user.click(button('Save Changes'));
            const saved = mockedAxiosPut.mock.calls.at(-1)?.[1];
            expect(saved.card_titles).toEqual({ repositories: 'Sample storage' });
            expect(saved).not.toHaveProperty('igsn_field_layout');
        });
        it('ignores a drop outside, rejects hidden targets and adjusts the index when dragging down in a card', async () => {
            const user = await open();
            await user.click(tab('Metadata fields'));
            const active = {
                id: 'field-project',
                data: { current: { source: 'general', field: 'project' } },
                rect: { current: { translated: { top: 21, height: 20 } } },
            };
            const drop = (card: string, position: number) => {
                const over = { id: 'row', data: { current: { card, position } }, rect: { top: 10, height: 20 } };
                act(() => dndContextMock.startHandlers.at(-1)?.({ active }));
                act(() => dndContextMock.overHandlers.at(-1)?.({ active, over: card ? over : null }));
                act(() => dndContextMock.handlers.at(-1)?.({ active, over: card ? over : null }));
            };
            drop('', 0);
            drop('igsn_drilling', 0);
            expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
            drop('general', 2);
            expect(screen.getByRole('status')).toHaveTextContent('Project moved to General, position 3');
            await user.click(button('Undo'));
            drop('acquisition', 1);
            expect(screen.getByRole('status')).toHaveTextContent('Project moved to Acquisition, position 3');
            await user.click(button('Save Changes'));
            expect(mockedAxiosPut.mock.calls.at(-1)?.[1].igsn_field_layout.acquisition.slice(0, 4)).toEqual([
                'material',
                'classification',
                'project',
                'rock_type',
            ]);
        });

        it('can reset both stored customizations and save without changing the order of cards', async () => {
            const user = await open({
                ...clone,
                card_titles: { general: 'Details' },
                igsn_field_layout: moveField(DEFAULT_FIELD_LAYOUT, 'purpose', 'acquisition', 2, []),
            });
            await user.click(tab('Cards & titles'));
            await user.click(button('Reset titles'));
            await user.click(tab('Metadata fields'));
            await user.click(button('Reset field layout'));
            await user.click(button('Save Changes'));
            expect(mockedAxiosPut.mock.calls.at(-1)?.[1]).toMatchObject({
                card_titles: null,
                igsn_field_layout: null,
                hidden_sections: IGSN_HIDDEN_SECTIONS,
            });
        });

        it('cancels a single title and rejects long titles, then resets titles independently', async () => {
            const user = await open({ ...clone, card_titles: { general: 'Sample facts' } });
            await user.click(tab('Cards & titles'));
            await user.click(button('Edit General title'));
            const input = screen.getByLabelText('Title for General');
            fireEvent.change(input, { target: { value: 'a'.repeat(121) } });
            expect(button('Save Changes')).toBeDisabled();
            await user.keyboard('{Escape}');
            expect(within(screen.getByRole('dialog')).getByText('Sample facts')).toBeInTheDocument();
            await user.click(button('Edit General title'));
            await user.click(button('Reset General title'));
            expect(button('Save Changes')).toBeEnabled();
            await user.click(button('Save Changes'));
            const saved = mockedAxiosPut.mock.calls.at(-1)?.[1];
            expect(saved.card_titles).toBeNull();
            expect(saved).not.toHaveProperty('igsn_field_layout');
        });
        it('can move from a hidden card into an empty card, undo, reset and recover from a hidden reset target', async () => {
            const user = await open({ ...clone, igsn_field_layout: moveField(DEFAULT_FIELD_LAYOUT, 'method_entries', 'general', 1, []) });
            await user.click(tab('Metadata fields'));
            await user.click(button('Reset field layout'));
            expect(button('Save Changes')).toBeDisabled();
            expect(screen.getByRole('alert')).toHaveTextContent('Show IGSN Methods');
            await user.selectOptions(screen.getByLabelText('Editor section'), 'settings');
            await user.selectOptions(screen.getByLabelText('Editor section'), 'fields');
            expect(screen.getByRole('status', { name: 'Field changes' })).toHaveTextContent('Default field layout restored.');
            await user.click(button('Undo'));
            expect(button('Save Changes')).toBeEnabled();
            await user.click(tab('Cards & titles'));
            await user.click(button('Show Drilling in right column'));
            await user.click(button('Show IGSN Methods in left column'));
            await user.click(tab('Metadata fields'));
            await user.click(button('Reset field layout'));
            await user.click(tab('Cards & titles'));
            await user.click(button('Hide IGSN Methods'));
            await user.click(tab('Metadata fields'));
            await user.selectOptions(screen.getByLabelText('First card'), 'igsn_methods');
            await user.selectOptions(screen.getByLabelText('Second card'), 'igsn_drilling');
            expect(screen.getByText('Drop a field here')).toBeInTheDocument();
            await user.click(button('Move Method entries from IGSN Methods'));
            await user.click(button('Move field'));
            expect(button('Save Changes')).toBeEnabled();
            await user.click(button('Save Changes'));
            expect(mockedAxiosPut.mock.calls.at(-1)?.[1].igsn_field_layout.igsn_drilling).toEqual(['method_entries']);
        });
        it('keeps the draft on validation failure and clears it on Cancel', async () => {
            const user = await open();
            await user.click(tab('Cards & titles'));
            await user.click(button('Edit General title'));
            fireEvent.change(screen.getByLabelText('Title for General'), { target: { value: 'Unconfirmed' } });
            await user.click(tab('Visibility'));
            mockedAxiosPut.mockRejectedValueOnce({
                isAxiosError: true,
                response: { data: { errors: { 'card_titles.general': ['Use a valid title.'] } } },
            });
            await user.click(button('Save Changes'));
            expect(await screen.findByRole('alert')).toHaveTextContent('Use a valid title.');
            expect(screen.getByLabelText('Title for General')).toHaveValue('Unconfirmed');
            await user.click(button('Cancel'));
            await user.click(button('Edit'));
            await user.click(tab('Cards & titles'));
            expect(screen.queryByText('Unconfirmed')).not.toBeInTheDocument();
        });
        it('offers a direct return to Cards & titles when all field cards are hidden', async () => {
            const user = await open({
                ...clone,
                left_column_order: [],
                right_column_order: ['version_notice'],
                hidden_sections: [
                    ...IGSN_LEFT_COLUMN_SECTIONS,
                    ...IGSN_HIDDEN_SECTIONS,
                    ...IGSN_RIGHT_COLUMN_SECTIONS.filter((id) => id !== 'version_notice'),
                ],
            });
            await user.click(tab('Metadata fields'));
            await user.click(button('Cards & titles'));
            expect(button('Show General in left column')).toBeEnabled();
        });
    });

    describe('Rendering', () => {
        it('renders page title and description', () => {
            render(<LandingPageTemplatesPage />);
            expect(screen.getByText('Landing Pages')).toBeInTheDocument();
            expect(screen.getByText(/Manage custom templates/i)).toBeInTheDocument();
        });

        it('renders the server-provided logo upload guidance', () => {
            render(<LandingPageTemplatesPage />);

            expect(screen.getByTestId('landing-page-logo-size-hint')).toHaveTextContent(
                'New and replacement header logos: use a 9:1 image. Recommended: 1800 × 200 px. Accepted range: 1080 × 120 to 2700 × 300 px. PNG, JPG, JPEG, WebP, max. 2 MB. Existing logos remain supported until replaced.',
            );
        });

        it('formats fractional logo size limits for display', () => {
            mockLogoUploadConstraints.maxSizeKb = 2500;

            render(<LandingPageTemplatesPage />);

            const hint = screen.getByTestId('landing-page-logo-size-hint');

            expect(hint).toHaveTextContent('max. 2.44 MB.');
            expect(hint).not.toHaveTextContent('2.44140625');
        });

        it('renders New Template button', () => {
            render(<LandingPageTemplatesPage />);
            expect(screen.getByRole('button', { name: /New Template/i })).toBeInTheDocument();
        });

        it('renders all template cards', () => {
            render(<LandingPageTemplatesPage />);
            expect(screen.getByText('Templates Resources')).toBeInTheDocument();
            expect(screen.getByText('Geophysics Template')).toBeInTheDocument();
            expect(screen.getByText('Minimal Template')).toBeInTheDocument();
        });

        it('shows Copy template badge on a built-in template', () => {
            render(<LandingPageTemplatesPage />);
            expect(screen.getByText('Copy template')).toBeInTheDocument();
        });

        it('uses a subtle muted background for default template cards', () => {
            render(<LandingPageTemplatesPage />);

            const defaultCard = screen.getByText('Templates Resources').closest('[data-slot="card"]');
            const customCard = screen.getByText('Geophysics Template').closest('[data-slot="card"]');

            expect(defaultCard).toHaveClass('bg-muted/20');
            expect(customCard).not.toHaveClass('bg-muted/20');
        });

        it('shows usage count badges', () => {
            render(<LandingPageTemplatesPage />);
            expect(screen.getByText('5 pages')).toBeInTheDocument();
            expect(screen.getByText('2 pages')).toBeInTheDocument();
        });

        it('shows "Built-in copy template" for a built-in template', () => {
            render(<LandingPageTemplatesPage />);
            expect(screen.getByText('Built-in copy template')).toBeInTheDocument();
        });

        it('shows creator name for custom templates', () => {
            render(<LandingPageTemplatesPage />);
            const creatorTexts = screen.getAllByText(/Created by Admin User/);
            expect(creatorTexts.length).toBe(2);
        });

        it('shows logo preview for templates with logo', () => {
            render(<LandingPageTemplatesPage />);
            const logoImg = screen.getByAltText('Geophysics Template logo');
            expect(logoImg).toBeInTheDocument();
            expect(logoImg).toHaveAttribute('src', customTemplate.logo_url);
        });

        it('shows section order lists', () => {
            render(<LandingPageTemplatesPage />);
            // Check section labels are rendered
            expect(screen.getAllByText('Abstract').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Methods').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Creators / Authors').length).toBeGreaterThanOrEqual(1);
        });

        it('shows creator, contributor, and citation author display limits on template cards', () => {
            render(<LandingPageTemplatesPage />);

            expect(screen.getAllByText('Creators shown').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Contributors shown').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Citation authors').length).toBeGreaterThanOrEqual(1);
            expect(screen.getByText('25')).toBeInTheDocument();
            expect(screen.getByText('75')).toBeInTheDocument();
            expect(screen.getByText('10')).toBeInTheDocument();
        });

        it('shows Edit, Upload Logo, and Delete buttons for custom templates', () => {
            render(<LandingPageTemplatesPage />);
            const editButtons = screen.getAllByRole('button', { name: /Edit/i });
            const deleteButtons = screen.getAllByRole('button', { name: /Delete/i });
            expect(editButtons.length).toBe(2); // 2 custom templates
            expect(deleteButtons.length).toBe(2);
        });

        it('does not show action buttons for default template', () => {
            mockTemplates = [defaultTemplate];
            render(<LandingPageTemplatesPage />);
            expect(screen.queryByRole('button', { name: /Edit/i })).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /Delete/i })).not.toBeInTheDocument();
        });

        it('shows a limits action for default templates', () => {
            mockTemplates = [defaultTemplate];
            render(<LandingPageTemplatesPage />);
            expect(screen.getByRole('button', { name: /Limits/i })).toBeInTheDocument();
        });

        it('shows empty state when no templates exist', () => {
            mockTemplates = [];
            render(<LandingPageTemplatesPage />);
            expect(screen.getByText(/No templates found/i)).toBeInTheDocument();
        });

        it('shows Upload Logo button for template without logo', () => {
            render(<LandingPageTemplatesPage />);
            expect(screen.getByRole('button', { name: /Upload Logo/i })).toBeInTheDocument();
        });

        it('shows Replace Logo button for template with logo', () => {
            render(<LandingPageTemplatesPage />);
            expect(screen.getByRole('button', { name: /Replace Logo/i })).toBeInTheDocument();
        });

        it('shows Remove logo button inside logo preview', () => {
            render(<LandingPageTemplatesPage />);
            expect(screen.getByRole('button', { name: /Remove logo/i })).toBeInTheDocument();
        });
    });

    // ─── Clone Dialog ────────────────────────────────────────────────────

    describe('Clone Dialog', () => {
        it('opens clone dialog when New Template is clicked', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /New Template/i }));

            expect(screen.getByText('Clone Copy Template')).toBeInTheDocument();
            expect(screen.getByLabelText('Template Name')).toBeInTheDocument();
        });

        it('clones template successfully', async () => {
            mockedAxiosPost.mockResolvedValue({ data: { message: 'Created', template: {} } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /New Template/i }));
            await user.type(screen.getByLabelText('Template Name'), 'My New Template');
            await user.click(screen.getByRole('button', { name: /Clone Template/i }));

            await waitFor(() => {
                expect(mockedAxiosPost).toHaveBeenCalledWith('/landing-pages', {
                    name: 'My New Template',
                    template_type: 'resource',
                    community_ids: [],
                });
            });
        });

        it('assigns GFZ and another community while cloning a Resource template', async () => {
            mockCommunities = [
                {
                    id: 10,
                    name: 'Specialized Community',
                    landing_page_template_id: defaultTemplate.id,
                    landing_page_template_name: defaultTemplate.name,
                    igsn_landing_page_template_id: defaultIgsnTemplate.id,
                    igsn_landing_page_template_name: defaultIgsnTemplate.name,
                },
                {
                    id: 11,
                    name: 'GFZ German Research Centre for Geosciences',
                    landing_page_template_id: defaultTemplate.id,
                    landing_page_template_name: defaultTemplate.name,
                    igsn_landing_page_template_id: defaultIgsnTemplate.id,
                    igsn_landing_page_template_name: defaultIgsnTemplate.name,
                },
            ];
            mockedAxiosPost.mockResolvedValue({ data: { message: 'Created', template: {} } });
            const user = userEvent.setup();

            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /New Template/i }));

            const specialized = screen.getByRole('checkbox', { name: /Specialized Community/i });
            const canonicalGfz = screen.getByRole('checkbox', {
                name: /GFZ German Research Centre for Geosciences/i,
            });

            expect(specialized).toBeEnabled();
            expect(canonicalGfz).toBeEnabled();
            expect(screen.getAllByText(/Currently assigned to Templates Resources; saving will move it/i)).toHaveLength(2);

            await user.click(canonicalGfz);
            await user.click(specialized);
            await user.type(screen.getByLabelText(/Template Name/i), 'Assigned Template');
            await user.click(screen.getByRole('button', { name: /Clone Template/i }));

            await waitFor(() => {
                expect(mockedAxiosPost).toHaveBeenCalledWith('/landing-pages', {
                    name: 'Assigned Template',
                    template_type: 'resource',
                    community_ids: expect.arrayContaining([10, 11]),
                });
                expect(mockedAxiosPost.mock.calls.at(-1)?.[1]?.community_ids).toHaveLength(2);
                expect(routerMock.reload).toHaveBeenCalledWith({ only: ['templates', 'communities'] });
            });
        });

        it('clears selected communities when the clone template type changes', async () => {
            mockCommunities = [
                {
                    id: 11,
                    name: 'GFZ German Research Centre for Geosciences',
                    landing_page_template_id: defaultTemplate.id,
                    landing_page_template_name: defaultTemplate.name,
                    igsn_landing_page_template_id: defaultIgsnTemplate.id,
                    igsn_landing_page_template_name: defaultIgsnTemplate.name,
                },
            ];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /New Template/i }));
            const community = screen.getByRole('checkbox', { name: /GFZ German Research Centre/i });
            await user.click(community);
            expect(community).toBeChecked();

            await user.click(screen.getByRole('combobox'));
            await user.click(screen.getByRole('option', { name: /IGSN.*Templates IGSN/i }));

            expect(screen.getByRole('checkbox', { name: /GFZ German Research Centre/i })).not.toBeChecked();
        });

        it('disables Clone button when name is empty', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /New Template/i }));

            const cloneButton = screen.getByRole('button', { name: /Clone Template/i });
            expect(cloneButton).toBeDisabled();
        });

        it('shows validation error on duplicate name', async () => {
            const { toast } = await import('sonner');
            mockedAxiosPost.mockRejectedValue({
                isAxiosError: true,
                response: { data: { errors: { name: ['The name has already been taken.'] } } },
            });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /New Template/i }));
            await user.type(screen.getByLabelText('Template Name'), 'Duplicate Name');
            await user.click(screen.getByRole('button', { name: /Clone Template/i }));

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('The name has already been taken.');
            });
        });

        it('shows generic error on clone failure', async () => {
            const { toast } = await import('sonner');
            mockedAxiosPost.mockRejectedValue(new Error('Network error'));
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /New Template/i }));
            await user.type(screen.getByLabelText('Template Name'), 'Test');
            await user.click(screen.getByRole('button', { name: /Clone Template/i }));

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Failed to clone template');
            });
        });

        it('clones via Enter key', async () => {
            mockedAxiosPost.mockResolvedValue({ data: { message: 'Created', template: {} } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /New Template/i }));
            const nameInput = screen.getByLabelText('Template Name');
            await user.type(nameInput, 'Enter Template');
            await user.keyboard('{Enter}');

            await waitFor(() => {
                expect(mockedAxiosPost).toHaveBeenCalledWith('/landing-pages', {
                    name: 'Enter Template',
                    template_type: 'resource',
                    community_ids: [],
                });
            });
        });

        it('closes clone dialog via Cancel', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /New Template/i }));
            expect(screen.getByText('Clone Copy Template')).toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /Cancel/i }));

            await waitFor(() => {
                expect(screen.queryByText('Clone Copy Template')).not.toBeInTheDocument();
            });
        });

        it('clones from the default IGSN template with igsn template type', async () => {
            mockedAxiosPost.mockResolvedValue({ data: { message: 'Created', template: {} } });
            mockTemplates = [defaultIgsnTemplate];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Clone this template/i }));
            await user.type(screen.getByLabelText('Template Name'), 'IGSN Clone');
            await user.click(screen.getByRole('button', { name: /Clone Template/i }));

            await waitFor(() => {
                expect(mockedAxiosPost).toHaveBeenCalledWith('/landing-pages', {
                    name: 'IGSN Clone',
                    template_type: 'igsn',
                    community_ids: [],
                });
            });
        });

        it('assigns GFZ and another community while cloning an IGSN template', async () => {
            mockedAxiosPost.mockResolvedValue({ data: { message: 'Created', template: {} } });
            mockTemplates = [defaultIgsnTemplate];
            mockCommunities = [
                {
                    id: 20,
                    name: 'ICDP',
                    landing_page_template_id: null,
                    landing_page_template_name: null,
                    igsn_landing_page_template_id: null,
                    igsn_landing_page_template_name: null,
                },
                {
                    id: 21,
                    name: 'GFZ German Research Centre for Geosciences',
                    landing_page_template_id: defaultTemplate.id,
                    landing_page_template_name: defaultTemplate.name,
                    igsn_landing_page_template_id: defaultIgsnTemplate.id,
                    igsn_landing_page_template_name: defaultIgsnTemplate.name,
                },
            ];
            const user = userEvent.setup();

            render(<LandingPageTemplatesPage />);
            await user.click(screen.getByRole('button', { name: /Clone this template/i }));

            const canonicalGfz = screen.getByRole('checkbox', { name: /GFZ German Research Centre/i });
            expect(canonicalGfz).toBeEnabled();
            expect(screen.getByText(/Currently assigned to Templates IGSN; saving will move it/i)).toBeInTheDocument();
            await user.click(canonicalGfz);
            await user.click(screen.getByRole('checkbox', { name: /ICDP/i }));
            await user.type(screen.getByLabelText('Template Name'), 'ICDP IGSN Template');
            await user.click(screen.getByRole('button', { name: /Clone Template/i }));

            await waitFor(() => {
                expect(mockedAxiosPost).toHaveBeenCalledWith('/landing-pages', {
                    name: 'ICDP IGSN Template',
                    template_type: 'igsn',
                    community_ids: [21, 20],
                });
            });
        });
    });

    // ─── Edit Dialog ─────────────────────────────────────────────────────

    describe('Edit Dialog', () => {
        it('opens edit dialog with template data', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const editButtons = screen.getAllByRole('button', { name: /Edit/i });
            await user.click(editButtons[0]);

            expect(screen.getByText('Edit Template')).toBeInTheDocument();
            const nameInput = screen.getByLabelText('Template Name') as HTMLInputElement;
            expect(nameInput.value).toBe('Geophysics Template');
            expect((screen.getByLabelText('Creators shown initially') as HTMLInputElement).value).toBe('25');
            expect((screen.getByLabelText('Contributors shown initially') as HTMLInputElement).value).toBe('75');
            expect((screen.getByLabelText('Citation authors before et al.') as HTMLInputElement).value).toBe('10');
            expect(screen.queryByRole('checkbox', { name: 'Show Drilling card' })).not.toBeInTheDocument();
        });

        it('restores a hidden Drilling module into the left column for a custom IGSN template', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [
                {
                    ...defaultIgsnTemplate,
                    id: 5,
                    is_default: false,
                    name: 'Custom IGSN Template',
                    created_by: 1,
                    creator: { id: 1, name: 'Admin User' },
                    landing_pages_count: 0,
                },
            ];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Edit/i }));
            await user.click(screen.getByRole('tab', { name: 'Cards & titles' }));
            await user.click(screen.getByRole('button', { name: 'Show Drilling in left column' }));
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    '/landing-pages/5',
                    expect.objectContaining({
                        left_column_order: expect.arrayContaining(['igsn_drilling']),
                        hidden_sections: expect.not.arrayContaining(['igsn_drilling']),
                    }),
                );
            });
        });

        it('hides visible IGSN cards while keeping Version Notice unhideable', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [
                {
                    ...defaultIgsnTemplate,
                    id: 5,
                    is_default: false,
                    name: 'Custom IGSN Template',
                    created_by: 1,
                    creator: { id: 1, name: 'Admin User' },
                    landing_pages_count: 0,
                },
            ];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Edit/i }));
            await user.click(screen.getByRole('tab', { name: 'Cards & titles' }));
            expect(screen.getByText('Hidden cards')).toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'Hide Version Notice' })).not.toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: 'Hide General' }));
            expect(screen.getByRole('button', { name: 'Show General in left column' })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Show General in right column' })).toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /Save Changes/i }));
            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    '/landing-pages/5',
                    expect.objectContaining({
                        left_column_order: expect.not.arrayContaining(['general']),
                        hidden_sections: expect.arrayContaining(['general']),
                    }),
                );
            });
        });

        it('saves template changes', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const editButtons = screen.getAllByRole('button', { name: /Edit/i });
            await user.click(editButtons[0]);

            const nameInput = screen.getByLabelText('Template Name');
            await user.clear(nameInput);
            await user.type(nameInput, 'Updated Template');

            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    `/landing-pages/${customTemplate.id}`,
                    expect.objectContaining({ name: 'Updated Template' }),
                );
                expect(routerMock.reload).toHaveBeenCalledWith({ only: ['templates', 'communities'] });
            });
        });

        it('saves custom template display limits', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const editButtons = screen.getAllByRole('button', { name: /Edit/i });
            await user.click(editButtons[0]);

            await user.clear(screen.getByLabelText('Creators shown initially'));
            await user.type(screen.getByLabelText('Creators shown initially'), '30');
            await user.clear(screen.getByLabelText('Contributors shown initially'));
            await user.type(screen.getByLabelText('Contributors shown initially'), '80');
            await user.clear(screen.getByLabelText('Citation authors before et al.'));
            await user.type(screen.getByLabelText('Citation authors before et al.'), '7');
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    `/landing-pages/${customTemplate.id}`,
                    expect.objectContaining({
                        creator_display_limit: 30,
                        contributor_display_limit: 80,
                        citation_author_display_limit: 7,
                    }),
                );
            });
        });

        it('shows every type, marks globally inactive options, and restores saved exclusions', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Edit/i })[0]);
            await user.click(screen.getByRole('tab', { name: 'Visibility' }));

            expect(screen.getByRole('group', { name: 'Dates visibility' })).toBeInTheDocument();
            expect(screen.getByRole('group', { name: 'Related Work visibility' })).toBeInTheDocument();
            expect(screen.getAllByText('Globally inactive')).toHaveLength(2);
            expect(screen.getByRole('checkbox', { name: /Created/i })).toBeChecked();
            expect(screen.getByRole('checkbox', { name: /Available/i })).not.toBeChecked();
            expect(screen.getByRole('checkbox', { name: /Is Cited By/i })).toBeChecked();
            expect(screen.getByRole('checkbox', { name: /^Cites/i })).not.toBeChecked();
        });

        it('saves the inverse type visibility selections for custom templates', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Edit/i })[0]);
            await user.click(screen.getByRole('tab', { name: 'Visibility' }));
            await user.click(screen.getByRole('checkbox', { name: /Created/i }));
            await user.click(screen.getByRole('checkbox', { name: /Available/i }));
            await user.click(screen.getByRole('checkbox', { name: /Is Cited By/i }));
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    `/landing-pages/${customTemplate.id}`,
                    expect.objectContaining({
                        excluded_date_type_ids: [1],
                        excluded_relation_type_ids: [11, 12],
                    }),
                );
            });
        });

        it('can hide and show every date type in one action', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Edit/i })[0]);
            await user.click(screen.getByRole('tab', { name: 'Visibility' }));
            const datesGroup = screen.getByRole('group', { name: 'Dates visibility' });

            await user.click(within(datesGroup).getByRole('button', { name: 'Hide all' }));
            expect(within(datesGroup).getByText('0 of 2 shown')).toBeInTheDocument();
            within(datesGroup)
                .getAllByRole('checkbox')
                .forEach((checkbox) => expect(checkbox).not.toBeChecked());

            await user.click(within(datesGroup).getByRole('button', { name: 'Show all' }));
            expect(within(datesGroup).getByText('2 of 2 shown')).toBeInTheDocument();
            within(datesGroup)
                .getAllByRole('checkbox')
                .forEach((checkbox) => expect(checkbox).toBeChecked());
        });

        it('saves only display limits for default templates', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [defaultTemplate];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Limits/i }));

            expect(screen.getByText('Edit Display Limits')).toBeInTheDocument();
            expect(screen.queryByLabelText('Template Name')).not.toBeInTheDocument();
            expect(screen.queryByRole('group', { name: 'Dates visibility' })).not.toBeInTheDocument();
            expect(screen.queryByRole('group', { name: 'Related Work visibility' })).not.toBeInTheDocument();

            await user.clear(screen.getByLabelText('Creators shown initially'));
            await user.type(screen.getByLabelText('Creators shown initially'), '35');
            await user.clear(screen.getByLabelText('Contributors shown initially'));
            await user.type(screen.getByLabelText('Contributors shown initially'), '45');
            await user.clear(screen.getByLabelText('Citation authors before et al.'));
            await user.type(screen.getByLabelText('Citation authors before et al.'), '15');
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith('/landing-pages/1', {
                    creator_display_limit: 35,
                    contributor_display_limit: 45,
                    citation_author_display_limit: 15,
                    community_ids: [],
                });
            });
        });

        it('keeps layout controls unavailable on the default IGSN template', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [defaultIgsnTemplate];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Limits/i }));
            expect(screen.queryByRole('button', { name: 'Show Drilling in left column' })).not.toBeInTheDocument();
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(`/landing-pages/${defaultIgsnTemplate.id}`, {
                    creator_display_limit: 50,
                    contributor_display_limit: 50,
                    citation_author_display_limit: 50,
                    community_ids: [],
                });
            });
        });

        it('allows GFZ to be moved to a custom IGSN template while editing', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            const customIgsnTemplate: LandingPageTemplateConfig = {
                ...defaultIgsnTemplate,
                id: 5,
                name: 'Custom GFZ IGSN Template',
                slug: 'custom-gfz-igsn-template',
                is_default: false,
                created_by: 1,
                creator: { id: 1, name: 'Admin User' },
                communities: [],
                communities_count: 0,
            };
            mockTemplates = [customIgsnTemplate];
            mockCommunities = [
                {
                    id: 21,
                    name: 'GFZ German Research Centre for Geosciences',
                    landing_page_template_id: defaultTemplate.id,
                    landing_page_template_name: defaultTemplate.name,
                    igsn_landing_page_template_id: defaultIgsnTemplate.id,
                    igsn_landing_page_template_name: defaultIgsnTemplate.name,
                },
            ];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /^Edit$/i }));
            const canonicalGfz = screen.getByRole('checkbox', { name: /GFZ German Research Centre/i });
            expect(canonicalGfz).toBeEnabled();
            expect(screen.getByText(/Currently assigned to Templates IGSN; saving will move it/i)).toBeInTheDocument();

            await user.click(canonicalGfz);
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith('/landing-pages/5', expect.objectContaining({ community_ids: [21] }));
            });
        });

        it('allows GFZ to be moved to a custom Resource template while editing', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [customTemplate];
            mockCommunities = [
                {
                    id: 21,
                    name: 'GFZ German Research Centre for Geosciences',
                    landing_page_template_id: defaultTemplate.id,
                    landing_page_template_name: defaultTemplate.name,
                    igsn_landing_page_template_id: defaultIgsnTemplate.id,
                    igsn_landing_page_template_name: defaultIgsnTemplate.name,
                },
            ];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /^Edit$/i }));
            const canonicalGfz = screen.getByRole('checkbox', { name: /GFZ German Research Centre/i });
            expect(canonicalGfz).toBeEnabled();
            expect(screen.getByText(/Currently assigned to Templates Resources; saving will move it/i)).toBeInTheDocument();

            await user.click(canonicalGfz);
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(`/landing-pages/${customTemplate.id}`, expect.objectContaining({ community_ids: [21] }));
            });
        });

        it('keeps the existing GFZ assignment read-only on the built-in IGSN copy template', async () => {
            mockTemplates = [
                {
                    ...defaultIgsnTemplate,
                    communities: [{ id: 21, name: 'GFZ German Research Centre for Geosciences' }],
                    communities_count: 1,
                },
            ];
            mockCommunities = [
                {
                    id: 21,
                    name: 'GFZ German Research Centre for Geosciences',
                    landing_page_template_id: defaultTemplate.id,
                    landing_page_template_name: defaultTemplate.name,
                    igsn_landing_page_template_id: defaultIgsnTemplate.id,
                    igsn_landing_page_template_name: defaultIgsnTemplate.name,
                },
            ];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Limits/i }));
            const canonicalGfz = screen.getByRole('checkbox', { name: /GFZ German Research Centre/i });

            expect(canonicalGfz).toBeChecked();
            expect(canonicalGfz).toBeDisabled();
            expect(screen.getByText(/Default assignment; select this community on another IGSN template to move it/i)).toBeInTheDocument();
        });

        it('allows a copy template to reclaim a community assigned to a custom template', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [defaultTemplate];
            mockCommunities = [
                {
                    id: 31,
                    name: 'Custom-assigned Community',
                    landing_page_template_id: customTemplate.id,
                    landing_page_template_name: customTemplate.name,
                    igsn_landing_page_template_id: defaultIgsnTemplate.id,
                    igsn_landing_page_template_name: defaultIgsnTemplate.name,
                },
            ];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Limits/i }));
            const community = screen.getByRole('checkbox', { name: /Custom-assigned Community/i });
            expect(community).toBeEnabled();
            expect(screen.getByText(/Currently assigned to Geophysics Template; saving will move it/i)).toBeInTheDocument();
            await user.click(community);
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith('/landing-pages/1', expect.objectContaining({ community_ids: [31] }));
            });
        });

        it('shows validation errors on save failure', async () => {
            const { toast } = await import('sonner');
            mockedAxiosPut.mockRejectedValue({
                isAxiosError: true,
                response: { data: { errors: { name: ['Name taken'], right_column_order: ['Invalid'] } } },
            });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const editButtons = screen.getAllByRole('button', { name: /Edit/i });
            await user.click(editButtons[0]);
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Name taken, Invalid');
            });
        });

        it('shows generic error on save failure without validation errors', async () => {
            const { toast } = await import('sonner');
            mockedAxiosPut.mockRejectedValue(new Error('Network error'));
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const editButtons = screen.getAllByRole('button', { name: /Edit/i });
            await user.click(editButtons[0]);
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Failed to update template');
            });
        });

        it('renders section order editors in edit dialog', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const editButtons = screen.getAllByRole('button', { name: /Edit/i });
            await user.click(editButtons[0]);
            await user.click(screen.getByRole('tab', { name: 'Cards & titles' }));

            const leftEditorTitle = screen.getByText('Left Column (sidebar)');
            const rightEditorTitle = screen.getByText('Right Column (main content)');

            expect(leftEditorTitle).toBeInTheDocument();
            expect(rightEditorTitle).toBeInTheDocument();
            expect(leftEditorTitle.compareDocumentPosition(rightEditorTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
            expect(screen.getByText(/Reorder modules, move them between columns, or hide and restore them/i)).toBeInTheDocument();
            expect(within(screen.getByRole('dialog')).getByText('Cite this Resource')).toBeInTheDocument();
        });

        it('hides and restores DOI modules with keyboard controls and persists the hidden zone', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);
            await user.click(screen.getAllByRole('button', { name: /Edit/i })[0]);
            await user.click(screen.getByRole('tab', { name: 'Cards & titles' }));
            const hideUsage = screen.getByRole('button', { name: 'Hide Usage' });
            act(() => hideUsage.focus());
            await user.keyboard('{Enter}');
            expect(within(screen.getByTestId('resource-hidden-column')).getByText('Usage')).toBeInTheDocument();
            const restore = screen.getByRole('button', { name: 'Show Usage in left column' });
            act(() => restore.focus());
            await user.keyboard('{Enter}');
            expect(within(screen.getByTestId('resource-left-column')).getByText('Usage')).toBeInTheDocument();
            await user.click(screen.getByRole('button', { name: 'Hide License & Rights' }));
            await user.click(screen.getByRole('button', { name: 'Hide Cite this Resource' }));
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));
            await waitFor(() =>
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    `/landing-pages/${customTemplate.id}`,
                    expect.objectContaining({
                        left_column_order: expect.arrayContaining(['usage']),
                        hidden_sections: ['licenses', 'citation'],
                    }),
                ),
            );
        });

        it('moves a Resource module to the other column and persists both complete columns', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Edit/i })[0]);
            await user.click(screen.getByRole('tab', { name: 'Cards & titles' }));

            act(() => dndContextMock.startHandlers.at(-1)?.({ active: { id: 'files' } }));
            act(() => dndContextMock.overHandlers.at(-1)?.({ active: { id: 'files' }, over: { id: 'abstract' } }));
            act(() => dndContextMock.handlers.at(-1)?.({ active: { id: 'files' }, over: { id: 'abstract' } }));

            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    `/landing-pages/${customTemplate.id}`,
                    expect.objectContaining({
                        left_column_order: expect.not.arrayContaining(['files']),
                        right_column_order: expect.arrayContaining(['files', 'abstract']),
                    }),
                );
            });

            const payload = mockedAxiosPut.mock.calls.at(-1)?.[1] as {
                left_column_order: string[];
                right_column_order: string[];
            };
            expect(payload.right_column_order.indexOf('files')).toBe(payload.right_column_order.indexOf('abstract') - 1);
            expect(new Set([...payload.left_column_order, ...payload.right_column_order]).size).toBe(RESOURCE_SECTIONS.length);
        });

        it('keeps Resource metadata grouped and restores the layout after a drop outside both columns', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Edit/i })[0]);
            await user.click(screen.getByRole('tab', { name: 'Cards & titles' }));

            act(() => dndContextMock.startHandlers.at(-1)?.({ active: { id: 'abstract' } }));
            act(() => dndContextMock.overHandlers.at(-1)?.({ active: { id: 'abstract' }, over: { id: 'files' } }));
            act(() => dndContextMock.handlers.at(-1)?.({ active: { id: 'abstract' }, over: null }));

            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            const payload = await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalled();

                return mockedAxiosPut.mock.calls.at(-1)?.[1] as {
                    left_column_order: string[];
                    right_column_order: string[];
                };
            });
            expect(payload.left_column_order).not.toContain('abstract');
            expect(payload.right_column_order).toContain('abstract');
        });

        it('shows only Resource modules in a Resource template editor', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Edit/i })[0]);
            await user.click(screen.getByRole('tab', { name: 'Cards & titles' }));

            const dialog = screen.getByRole('dialog');
            expect(within(dialog).queryByText('General')).not.toBeInTheDocument();
            expect(within(dialog).queryByText('Sample Family')).not.toBeInTheDocument();
            expect(within(dialog).queryByText('Acquisition')).not.toBeInTheDocument();
            expect(within(dialog).queryByText('Repositories')).not.toBeInTheDocument();
            expect(within(dialog).queryByText('Sample Image')).not.toBeInTheDocument();
            expect(within(dialog).getByText('Files & Downloads')).toBeInTheDocument();
            expect(within(dialog).getByText('Location / Map')).toBeInTheDocument();
        });

        it('reorders citation by drag-and-drop and persists it exactly once', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const editButtons = screen.getAllByRole('button', { name: /Edit/i });
            await user.click(editButtons[0]);
            await user.click(screen.getByRole('tab', { name: 'Cards & titles' }));

            expect(dndContextMock.handlers.length).toBeGreaterThan(0);

            act(() => {
                for (const handler of dndContextMock.handlers) {
                    handler({
                        active: { id: 'citation' },
                        over: { id: 'files' },
                    });
                }
            });

            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    `/landing-pages/${customTemplate.id}`,
                    expect.objectContaining({
                        left_column_order: ['contact', 'citation', 'files', 'licenses', 'dates', 'related_work'],
                    }),
                );
            });

            const payload = mockedAxiosPut.mock.calls.at(-1)?.[1] as { left_column_order: string[] };
            expect(payload.left_column_order.filter((key) => key === 'citation')).toHaveLength(1);
        });

        it('preserves known IGSN visibility and moves missing legacy modules into the hidden zone', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [
                {
                    ...defaultIgsnTemplate,
                    id: 5,
                    is_default: false,
                    name: 'Legacy IGSN Template',
                    created_by: 1,
                    creator: { id: 1, name: 'Admin User' },
                    landing_pages_count: 0,
                    left_column_order: ['contact', 'files', 'model_description', 'related_work'] as LandingPageTemplateConfig['left_column_order'],
                },
            ];

            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Edit/i }));
            await user.click(screen.getByRole('tab', { name: 'Cards & titles' }));

            const dialog = screen.getByRole('dialog');
            expect(within(dialog).queryByText('Files & Downloads')).not.toBeInTheDocument();
            expect(within(dialog).getByText('General')).toBeInTheDocument();
            expect(within(dialog).getByText('Sample Family')).toBeInTheDocument();
            expect(within(dialog).getByText('Acquisition')).toBeInTheDocument();
            expect(within(dialog).getByText('IGSN Methods')).toBeInTheDocument();
            expect(within(dialog).getByText('Drilling')).toBeInTheDocument();
            expect(within(dialog).getByText('License & Rights')).toBeInTheDocument();
            expect(within(dialog).getByText('Cite This Resource')).toBeInTheDocument();
            expect(within(dialog).getByText('Sample Image')).toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    '/landing-pages/5',
                    expect.objectContaining({
                        left_column_order: ['contact', 'model_description', 'related_work'],
                        hidden_sections: expect.arrayContaining(['general', 'sample_family', 'repositories', 'map', 'dates', 'citation']),
                    }),
                );
            });
        });

        it('restores the original IGSN layout when a cross-column drag ends outside both columns', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [
                {
                    ...defaultIgsnTemplate,
                    id: 6,
                    is_default: false,
                    name: 'Custom IGSN Template',
                    created_by: 1,
                    creator: { id: 1, name: 'Admin User' },
                    landing_pages_count: 0,
                },
            ];

            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);
            await user.click(screen.getByRole('button', { name: /Edit/i }));
            await user.click(screen.getByRole('tab', { name: 'Cards & titles' }));

            act(() => dndContextMock.startHandlers.at(-1)?.({ active: { id: 'general' } }));
            dndContextMock.overColumn = 'igsn-right-column';
            act(() => dndContextMock.overHandlers.at(-1)?.({ active: { id: 'general' }, over: { id: 'igsn-right-column' } }));
            expect(screen.getByTestId('igsn-right-column')).toHaveClass('border-primary');
            expect(screen.getByTestId('igsn-left-column')).not.toHaveClass('border-primary');
            dndContextMock.overColumn = null;
            act(() => dndContextMock.handlers.at(-1)?.({ active: { id: 'general' }, over: null }));
            expect(screen.getByTestId('igsn-right-column')).not.toHaveClass('border-primary');

            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    '/landing-pages/6',
                    expect.objectContaining({
                        left_column_order: expect.arrayContaining(['general']),
                        hidden_sections: IGSN_HIDDEN_SECTIONS,
                    }),
                );
            });
        });

        it('applies a cross-column IGSN drop exactly once at the hovered module', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [
                {
                    ...defaultIgsnTemplate,
                    id: 7,
                    is_default: false,
                    name: 'Cross-column IGSN Template',
                    created_by: 1,
                    creator: { id: 1, name: 'Admin User' },
                    landing_pages_count: 0,
                },
            ];

            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);
            await user.click(screen.getByRole('button', { name: /Edit/i }));
            await user.click(screen.getByRole('tab', { name: 'Cards & titles' }));

            act(() => dndContextMock.startHandlers.at(-1)?.({ active: { id: 'general' } }));
            act(() => dndContextMock.overHandlers.at(-1)?.({ active: { id: 'general' }, over: { id: 'contributors' } }));
            act(() => dndContextMock.handlers.at(-1)?.({ active: { id: 'general' }, over: { id: 'contributors' } }));

            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    '/landing-pages/7',
                    expect.objectContaining({
                        left_column_order: expect.not.arrayContaining(['general']),
                        right_column_order: expect.arrayContaining(['general', 'contributors']),
                    }),
                );
            });

            const payload = mockedAxiosPut.mock.calls.at(-1)?.[1] as { right_column_order: string[] };
            expect(payload.right_column_order.indexOf('general')).toBe(payload.right_column_order.indexOf('contributors') - 1);
        });

        it('normalizes middle location to the end before saving', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [
                {
                    ...customTemplateNoLogo,
                    right_column_order: middleLocationRightOrder,
                },
            ];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Edit/i }));
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    `/landing-pages/${customTemplateNoLogo.id}`,
                    expect.objectContaining({
                        right_column_order: defaultRightOrder,
                    }),
                );
            });
        });

        it('expands legacy descriptions while preserving leading location before saving', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [
                {
                    ...customTemplateNoLogo,
                    right_column_order: legacyLocationFirstRightOrder,
                },
            ];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Edit/i }));
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    `/landing-pages/${customTemplateNoLogo.id}`,
                    expect.objectContaining({
                        right_column_order: expandedLegacyLocationFirstOrder,
                    }),
                );
            });
        });

        it('drops unknown and duplicate right column keys before saving', async () => {
            mockedAxiosPut.mockResolvedValue({ data: { message: 'Updated', template: {} } });
            mockTemplates = [
                {
                    ...customTemplateNoLogo,
                    right_column_order: dirtyRightOrder,
                },
            ];
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Edit/i }));
            await user.click(screen.getByRole('button', { name: /Save Changes/i }));

            await waitFor(() => {
                expect(mockedAxiosPut).toHaveBeenCalledWith(
                    `/landing-pages/${customTemplateNoLogo.id}`,
                    expect.objectContaining({
                        right_column_order: defaultRightOrder,
                    }),
                );
            });
        });

        it('closes edit dialog via Cancel', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const editButtons = screen.getAllByRole('button', { name: /Edit/i });
            await user.click(editButtons[0]);
            expect(screen.getByText('Edit Template')).toBeInTheDocument();

            const cancelButtons = screen.getAllByRole('button', { name: /Cancel/i });
            await user.click(cancelButtons[cancelButtons.length - 1]);

            await waitFor(() => {
                expect(screen.queryByText('Edit Template')).not.toBeInTheDocument();
            });
        });

        it('disables Save when name is empty', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const editButtons = screen.getAllByRole('button', { name: /Edit/i });
            await user.click(editButtons[0]);

            const nameInput = screen.getByLabelText('Template Name');
            await user.clear(nameInput);

            const saveButton = screen.getByRole('button', { name: /Save Changes/i });
            expect(saveButton).toBeDisabled();
        });
    });

    // ─── Delete Dialog ───────────────────────────────────────────────────

    describe('Delete Dialog', () => {
        it('opens delete confirmation for custom template', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const deleteButtons = screen.getAllByRole('button', { name: /Delete/i });
            await user.click(deleteButtons[0]);

            expect(screen.getByText('Delete Template')).toBeInTheDocument();
            const matches = screen.getAllByText(/Geophysics Template/);
            expect(matches.length).toBeGreaterThanOrEqual(2); // card + dialog
        });

        it('shows in-use warning in delete dialog', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const deleteButtons = screen.getAllByRole('button', { name: /Delete/i });
            await user.click(deleteButtons[0]); // Geophysics Template has 2 pages

            expect(screen.getByText(/currently used by 2 landing page/i)).toBeInTheDocument();
        });

        it('lists the DOIs that use the template with links into the Resource list', async () => {
            mockedAxiosGet.mockResolvedValue({
                data: {
                    template_type: 'resource',
                    total: 2,
                    limit: 50,
                    landing_pages: [
                        {
                            landing_page_id: 21,
                            resource_id: 7,
                            identifier: '10.5880/GFZ.1.2.2026.001',
                            title: 'Seismic data',
                            is_published: true,
                            list_url: '/resources?search=10.5880%2FGFZ.1.2.2026.001',
                        },
                        {
                            landing_page_id: 22,
                            resource_id: 8,
                            identifier: null,
                            title: 'Unregistered dataset',
                            is_published: false,
                            list_url: '/resources?search=Unregistered%20dataset',
                        },
                    ],
                    communities: [],
                },
            });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Delete/i })[0]); // Geophysics Template has 2 pages

            expect(mockedAxiosGet).toHaveBeenCalledWith(
                `/landing-pages/${customTemplate.id}/usage`,
                expect.objectContaining({ signal: expect.any(AbortSignal) }),
            );
            const list = await screen.findByRole('list', { name: 'Landing pages using this template' });
            expect(within(list).getByRole('link', { name: '10.5880/GFZ.1.2.2026.001' })).toHaveAttribute(
                'href',
                '/resources?search=10.5880%2FGFZ.1.2.2026.001',
            );
            expect(within(list).getByRole('link', { name: 'Draft #8' })).toHaveAttribute('href', '/resources?search=Unregistered%20dataset');
            expect(screen.getByRole('heading', { name: 'DOIs using this template' })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /Copy IDs/i })).toBeInTheDocument();
        });

        it('enables Delete when the loaded usage shows the template is no longer in use', async () => {
            mockedAxiosGet.mockResolvedValue({ data: { template_type: 'resource', total: 0, limit: 50, landing_pages: [], communities: [] } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Delete/i })[0]); // cards still say 2 pages

            await waitFor(() => expect(screen.queryByText(/currently used by/i)).not.toBeInTheDocument());
            expect(screen.queryByTestId('template-usage')).not.toBeInTheDocument();
            expect(screen.getAllByRole('button', { name: /Delete/i }).find((btn) => btn.closest('[role="alertdialog"]'))).toBeEnabled();
        });

        it('shows the count of the loaded usage instead of the stale count of the card', async () => {
            mockedAxiosGet.mockResolvedValue({ data: { template_type: 'resource', total: 5, limit: 50, landing_pages: [], communities: [] } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Delete/i })[0]);

            expect(await screen.findByText(/currently used by 5 landing page/i)).toBeInTheDocument();
            expect(mockedAxiosGet).toHaveBeenCalledTimes(1);
            expect(screen.getAllByRole('button', { name: /Delete/i }).find((btn) => btn.closest('[role="alertdialog"]'))).toBeDisabled();
        });

        it('does not request the usage of an unused template', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Delete/i })[1]); // Minimal Template (no pages)

            expect(screen.getByText('Delete Template')).toBeInTheDocument();
            expect(mockedAxiosGet).not.toHaveBeenCalled();
            expect(screen.queryByTestId('template-usage')).not.toBeInTheDocument();
        });

        it('names the communities that block deleting a template without landing pages', async () => {
            mockTemplates = [
                {
                    ...customTemplateNoLogo,
                    communities: [{ id: 4, name: 'ICDP' }],
                    communities_count: 1,
                },
            ];
            mockedAxiosGet.mockResolvedValue({
                data: { template_type: 'resource', total: 0, limit: 50, landing_pages: [], communities: [{ id: 4, name: 'ICDP' }] },
            });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Delete/i }));

            await waitFor(() => expect(mockedAxiosGet).toHaveBeenCalledWith(`/landing-pages/${customTemplateNoLogo.id}/usage`, expect.anything()));
            expect(screen.getByTestId('template-usage-communities')).toHaveTextContent('Assigned to community: ICDP.');
            expect(screen.queryByRole('list', { name: 'Landing pages using this template' })).not.toBeInTheDocument();
            const confirmDelete = screen.getAllByRole('button', { name: /Delete/i }).find((btn) => btn.closest('[role="alertdialog"]'));
            expect(confirmDelete).toBeDisabled();
        });

        it('deletes template successfully', async () => {
            mockedAxiosDelete.mockResolvedValue({ data: { message: 'Deleted' } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const deleteButtons = screen.getAllByRole('button', { name: /Delete/i });
            await user.click(deleteButtons[1]); // Minimal Template (no pages)

            // Click the Delete button in the AlertDialog
            const confirmDelete = screen.getAllByRole('button', { name: /Delete/i });
            const alertDialogDelete = confirmDelete.find((btn) => btn.className.includes('destructive') || btn.closest('[role="alertdialog"]'));
            if (alertDialogDelete) await user.click(alertDialogDelete);

            await waitFor(() => {
                expect(mockedAxiosDelete).toHaveBeenCalledWith(`/landing-pages/${customTemplateNoLogo.id}`);
            });
        });

        it('disables delete button when template is in use', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            // Open delete dialog for template with landing_pages_count > 0
            const deleteButtons = screen.getAllByRole('button', { name: /Delete/i });
            await user.click(deleteButtons[0]);

            // The confirm button inside the AlertDialog should be disabled
            const confirmButtons = screen.getAllByRole('button', { name: /Delete/i });
            const alertDialogDelete = confirmButtons.find((btn) => btn.closest('[role="alertdialog"]'));
            expect(alertDialogDelete).toBeDisabled();
        });

        it('shows generic error on delete failure', async () => {
            const { toast } = await import('sonner');
            mockedAxiosDelete.mockRejectedValue(new Error('Network error'));
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const deleteButtons = screen.getAllByRole('button', { name: /Delete/i });
            await user.click(deleteButtons[1]);

            const confirmButtons = screen.getAllByRole('button', { name: /Delete/i });
            const alertDialogDelete = confirmButtons.find((btn) => btn.closest('[role="alertdialog"]'));
            if (alertDialogDelete) await user.click(alertDialogDelete);

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Failed to delete template');
            });
        });

        it('shows backend delete error message when provided', async () => {
            const { toast } = await import('sonner');
            mockedAxiosDelete.mockRejectedValue({
                isAxiosError: true,
                response: { data: { message: 'Template is currently in use.' } },
            });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const deleteButtons = screen.getAllByRole('button', { name: /Delete/i });
            await user.click(deleteButtons[1]);

            const confirmButtons = screen.getAllByRole('button', { name: /Delete/i });
            const alertDialogDelete = confirmButtons.find((btn) => btn.closest('[role="alertdialog"]'));
            if (alertDialogDelete) await user.click(alertDialogDelete);

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Template is currently in use.');
            });
            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
            expect(mockedAxiosGet).not.toHaveBeenCalled();
        });

        const confirmDeleteButton = () => screen.getAllByRole('button', { name: /Delete/i }).find((btn) => btn.closest('[role="alertdialog"]'));

        it('keeps the dialog open and lists the blocking pages when the server rejects a deletion with stale counts', async () => {
            const { toast } = await import('sonner');
            const usageUrl = `/landing-pages/${customTemplateNoLogo.id}/usage`;
            mockedAxiosDelete.mockRejectedValue({
                isAxiosError: true,
                response: {
                    status: 422,
                    data: {
                        message: 'This template is currently used by 1 landing page(s) and cannot be deleted.',
                        error: 'template_in_use',
                        usage_url: usageUrl,
                    },
                },
            });
            mockedAxiosGet.mockResolvedValue({
                data: {
                    template_type: 'resource',
                    total: 1,
                    limit: 50,
                    landing_pages: [
                        {
                            landing_page_id: 31,
                            resource_id: 9,
                            identifier: '10.5880/GFZ.NEW',
                            title: 'Assigned in another session',
                            is_published: false,
                            list_url: '/resources?search=10.5880%2FGFZ.NEW',
                        },
                    ],
                    communities: [{ id: 4, name: 'ICDP' }],
                },
            });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Delete/i })[1]); // Minimal Template: counts say unused
            expect(mockedAxiosGet).not.toHaveBeenCalled();
            await user.click(confirmDeleteButton()!);

            const list = await screen.findByRole('list', { name: 'Landing pages using this template' });
            expect(within(list).getByRole('link', { name: '10.5880/GFZ.NEW' })).toHaveAttribute('href', '/resources?search=10.5880%2FGFZ.NEW');
            expect(toast.error).toHaveBeenCalledWith('This template is currently used by 1 landing page(s) and cannot be deleted.');
            expect(mockedAxiosGet).toHaveBeenCalledTimes(1);
            expect(mockedAxiosGet).toHaveBeenCalledWith(usageUrl);
            expect(routerMock.reload).toHaveBeenCalledWith({ only: ['templates'] });
            expect(screen.getByRole('alertdialog')).toBeInTheDocument();
            expect(screen.getByText(/currently used by 1 landing page/i)).toBeInTheDocument();
            expect(screen.getByTestId('template-usage-communities')).toHaveTextContent('Assigned to community: ICDP.');
            expect(confirmDeleteButton()).toBeDisabled();
        });

        it('closes the dialog when the usage of a rejected deletion cannot be loaded', async () => {
            mockedAxiosDelete.mockRejectedValue({
                isAxiosError: true,
                response: {
                    status: 422,
                    data: { message: 'Blocked', error: 'template_assigned_to_communities', usage_url: '/landing-pages/3/usage' },
                },
            });
            mockedAxiosGet.mockRejectedValue(new Error('Network error'));
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Delete/i })[1]);
            await user.click(confirmDeleteButton()!);

            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
            expect(mockedAxiosGet).toHaveBeenCalledWith('/landing-pages/3/usage');
        });

        it('ignores a usage URL on errors other than 422', async () => {
            mockedAxiosDelete.mockRejectedValue({
                isAxiosError: true,
                response: { status: 500, data: { message: 'Server error', usage_url: '/landing-pages/3/usage' } },
            });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Delete/i })[1]);
            await user.click(confirmDeleteButton()!);

            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
            expect(mockedAxiosGet).not.toHaveBeenCalled();
        });

        it('ignores the usage of a rejected deletion that arrives after another template was opened', async () => {
            let resolveStaleUsage!: (value: unknown) => void;
            mockedAxiosDelete.mockRejectedValue({
                isAxiosError: true,
                response: { status: 422, data: { message: 'Blocked', usage_url: '/landing-pages/3/usage' } },
            });
            mockedAxiosGet.mockImplementation((url: string) =>
                url === '/landing-pages/3/usage'
                    ? new Promise((resolve) => {
                          resolveStaleUsage = resolve;
                      })
                    : Promise.resolve({ data: { template_type: 'resource', total: 2, limit: 50, landing_pages: [], communities: [] } }),
            );
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Delete/i })[1]); // Minimal Template
            await user.click(confirmDeleteButton()!);
            await waitFor(() => expect(mockedAxiosGet).toHaveBeenCalledWith('/landing-pages/3/usage'));

            await user.click(screen.getByRole('button', { name: 'Cancel' }));
            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
            await user.click(screen.getAllByRole('button', { name: /Delete/i })[0]); // Geophysics Template, 2 pages

            await act(async () => {
                resolveStaleUsage({
                    data: { template_type: 'resource', total: 7, limit: 50, landing_pages: [], communities: [{ id: 4, name: 'ICDP' }] },
                });
            });

            expect(screen.getByRole('alertdialog')).toHaveTextContent('Geophysics Template');
            expect(screen.getByText(/currently used by 2 landing page/i)).toBeInTheDocument();
            expect(screen.queryByText(/currently used by 7 landing page/i)).not.toBeInTheDocument();
            expect(screen.queryByTestId('template-usage-communities')).not.toBeInTheDocument();
        });

        it('ignores the usage of a rejected deletion that arrives after the same template was reopened', async () => {
            let resolveStaleUsage!: (value: unknown) => void;
            mockedAxiosDelete.mockRejectedValue({
                isAxiosError: true,
                response: { status: 422, data: { message: 'Blocked', usage_url: '/landing-pages/3/usage' } },
            });
            mockedAxiosGet.mockImplementation(
                () =>
                    new Promise((resolve) => {
                        resolveStaleUsage = resolve;
                    }),
            );
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Delete/i })[1]); // Minimal Template
            await user.click(confirmDeleteButton()!);
            await waitFor(() => expect(mockedAxiosGet).toHaveBeenCalledWith('/landing-pages/3/usage'));

            await user.click(screen.getByRole('button', { name: 'Cancel' }));
            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
            await user.click(screen.getAllByRole('button', { name: /Delete/i })[1]); // same template again

            await act(async () => {
                resolveStaleUsage({
                    data: { template_type: 'resource', total: 7, limit: 50, landing_pages: [], communities: [{ id: 4, name: 'ICDP' }] },
                });
            });

            expect(screen.getByRole('alertdialog')).toHaveTextContent('Minimal Template');
            expect(screen.queryByText(/currently used by 7 landing page/i)).not.toBeInTheDocument();
            expect(screen.queryByTestId('template-usage')).not.toBeInTheDocument();
            expect(confirmDeleteButton()).toBeEnabled();
        });

        describe('when the deletion settles after the dialog was closed and reopened', () => {
            async function startDeleteThenReopen(reopenIndex: number) {
                let settleDelete!: { resolve: (value: unknown) => void; reject: (reason: unknown) => void };
                mockedAxiosDelete.mockImplementation(
                    () =>
                        new Promise((resolve, reject) => {
                            settleDelete = { resolve, reject };
                        }),
                );
                const user = userEvent.setup();
                render(<LandingPageTemplatesPage />);

                await user.click(screen.getAllByRole('button', { name: /Delete/i })[1]); // Minimal Template
                await user.click(confirmDeleteButton()!);
                await waitFor(() => expect(mockedAxiosDelete).toHaveBeenCalledWith(`/landing-pages/${customTemplateNoLogo.id}`));

                await user.click(screen.getByRole('button', { name: 'Cancel' }));
                await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
                await user.click(screen.getAllByRole('button', { name: /Delete/i })[reopenIndex]);
                mockedAxiosGet.mockClear();

                return settleDelete;
            }

            it('ignores a late rejection with a usage URL', async () => {
                const settleDelete = await startDeleteThenReopen(0); // Geophysics Template

                await act(async () => {
                    settleDelete.reject({
                        isAxiosError: true,
                        response: { status: 422, data: { message: 'Blocked', usage_url: '/landing-pages/3/usage' } },
                    });
                });

                expect(mockedAxiosGet).not.toHaveBeenCalledWith('/landing-pages/3/usage');
                expect(routerMock.reload).toHaveBeenCalledWith({ only: ['templates'] });
                expect(screen.getByRole('alertdialog')).toHaveTextContent('Geophysics Template');
                expect(screen.getByText(/currently used by 2 landing page/i)).toBeInTheDocument();
            });

            it('keeps the reopened dialog after a late rejection without usage URL', async () => {
                const { toast } = await import('sonner');
                const settleDelete = await startDeleteThenReopen(1); // same template

                await act(async () => {
                    settleDelete.reject(new Error('Network error'));
                });

                expect(toast.error).toHaveBeenCalledWith('Failed to delete template');
                expect(screen.getByRole('alertdialog')).toHaveTextContent('Minimal Template');
                expect(confirmDeleteButton()).toBeEnabled();
            });

            it('keeps the reopened dialog after a late success', async () => {
                const { toast } = await import('sonner');
                const settleDelete = await startDeleteThenReopen(0); // Geophysics Template

                await act(async () => {
                    settleDelete.resolve({ data: { message: 'Deleted' } });
                });

                expect(toast.success).toHaveBeenCalledWith('Template deleted successfully');
                expect(routerMock.reload).toHaveBeenCalledWith({ only: ['templates'] });
                expect(screen.getByRole('alertdialog')).toHaveTextContent('Geophysics Template');
            });
        });

        it('fetches the usage again when the dialog is reopened after a rejected deletion', async () => {
            mockedAxiosDelete.mockRejectedValue({
                isAxiosError: true,
                response: { status: 422, data: { message: 'Blocked', usage_url: '/landing-pages/3/usage' } },
            });
            mockedAxiosGet.mockResolvedValue({
                data: { template_type: 'resource', total: 1, limit: 50, landing_pages: [], communities: [] },
            });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getAllByRole('button', { name: /Delete/i })[1]);
            await user.click(confirmDeleteButton()!);
            await screen.findByRole('list', { name: 'Landing pages using this template' });

            await user.click(screen.getByRole('button', { name: 'Cancel' }));
            await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
            await user.click(screen.getAllByRole('button', { name: /Delete/i })[0]); // Geophysics Template

            await waitFor(() =>
                expect(mockedAxiosGet).toHaveBeenLastCalledWith(
                    `/landing-pages/${customTemplate.id}/usage`,
                    expect.objectContaining({ signal: expect.any(AbortSignal) }),
                ),
            );
        });
    });

    // ─── Logo Management ─────────────────────────────────────────────────

    describe('Logo Management', () => {
        it('triggers file input when Upload Logo is clicked', async () => {
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            const uploadButton = screen.getByRole('button', { name: /Upload Logo/i });
            await user.click(uploadButton);

            // The hidden file input should exist
            const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
            expect(fileInput).toBeInTheDocument();
            expect(fileInput).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp');
        });

        it('uploads logo file on selection', async () => {
            mockedAxiosPost.mockResolvedValue({ data: { message: 'Logo uploaded', template: {} } });
            render(<LandingPageTemplatesPage />);

            // Click Upload Logo to set logoTargetId
            const uploadButton = screen.getByRole('button', { name: /Upload Logo/i });
            fireEvent.click(uploadButton);

            // Simulate file selection on the hidden input
            const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
            const file = new File(['logo-data'], 'test-logo.png', { type: 'image/png' });
            fireEvent.change(fileInput, { target: { files: [file] } });

            await waitFor(() => {
                expect(mockedAxiosPost).toHaveBeenCalledWith(
                    `/landing-pages/${customTemplateNoLogo.id}/logo`,
                    expect.any(FormData),
                    expect.objectContaining({ headers: { 'Content-Type': 'multipart/form-data' } }),
                );
            });
        });

        it('shows error on logo upload failure', async () => {
            const { toast } = await import('sonner');
            mockedAxiosPost.mockRejectedValue({
                isAxiosError: true,
                response: { data: { errors: { logo: ['File too large'] } } },
            });
            render(<LandingPageTemplatesPage />);

            const uploadButton = screen.getByRole('button', { name: /Upload Logo/i });
            fireEvent.click(uploadButton);

            const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
            const file = new File(['huge-logo-data'], 'huge-logo.png', { type: 'image/png' });
            fireEvent.change(fileInput, { target: { files: [file] } });

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('File too large');
            });
        });

        it('shows generic error on logo upload failure', async () => {
            const { toast } = await import('sonner');
            mockedAxiosPost.mockRejectedValue(new Error('Network'));
            render(<LandingPageTemplatesPage />);

            const uploadButton = screen.getByRole('button', { name: /Upload Logo/i });
            fireEvent.click(uploadButton);

            const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
            const file = new File(['data'], 'logo.png', { type: 'image/png' });
            fireEvent.change(fileInput, { target: { files: [file] } });

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Failed to upload logo');
            });
        });

        it('deletes logo when remove button is clicked', async () => {
            mockedAxiosDelete.mockResolvedValue({ data: { message: 'Removed' } });
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Remove logo/i }));

            await waitFor(() => {
                expect(mockedAxiosDelete).toHaveBeenCalledWith(`/landing-pages/${customTemplate.id}/logo`);
            });
        });

        it('shows error on logo delete failure', async () => {
            const { toast } = await import('sonner');
            mockedAxiosDelete.mockRejectedValue(new Error('Failed'));
            const user = userEvent.setup();
            render(<LandingPageTemplatesPage />);

            await user.click(screen.getByRole('button', { name: /Remove logo/i }));

            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Failed to remove logo');
            });
        });
    });

    // ─── Section Labels ──────────────────────────────────────────────────

    describe('Section Labels', () => {
        it('renders right column section labels', () => {
            render(<LandingPageTemplatesPage />);
            expect(screen.getAllByText('Abstract').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Methods').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Technical Information').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Series Information').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Table of Contents').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Additional Information').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Creators / Authors').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Contributors').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Funding References').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Keywords / Subjects').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Metadata Download').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Location / Map').length).toBeGreaterThanOrEqual(1);
        });

        it('renders left column section labels', () => {
            render(<LandingPageTemplatesPage />);
            expect(screen.getAllByText('Files & Downloads').length).toBeGreaterThanOrEqual(1);
            expect(screen.getAllByText('Contact Person').length).toBeGreaterThanOrEqual(1);
            expect(screen.queryByText('Model / Method Description')).not.toBeInTheDocument();
            expect(screen.getAllByText('Related Work').length).toBeGreaterThanOrEqual(1);
        });
    });

    // ─── Creator Display ─────────────────────────────────────────────────

    describe('Creator Display', () => {
        it('shows Unknown when creator is null', () => {
            mockTemplates = [
                {
                    ...customTemplateNoLogo,
                    creator: null,
                },
            ];
            render(<LandingPageTemplatesPage />);
            expect(screen.getByText(/Created by Unknown/i)).toBeInTheDocument();
        });

        it('shows singular page count', () => {
            mockTemplates = [
                {
                    ...customTemplate,
                    landing_pages_count: 1,
                },
            ];
            render(<LandingPageTemplatesPage />);
            expect(screen.getByText('1 page')).toBeInTheDocument();
        });
    });
});

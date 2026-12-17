import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { act, render as rawRender, screen, waitFor, within } from '@tests/vitest/utils/render';
import axios from 'axios';
import { toast } from 'sonner';

import DataCiteForm, { canAddLicense, canAddTitle, type DataCiteFormProps } from '@/components/curation/datacite-form';
import { useRorAffiliations } from '@/hooks/use-ror-affiliations';
import { feedback } from '@/lib/feedback';
import type { DateType, DescriptionType, Language, License, ResourceType, Role, TitleType } from '@/types';
import type { LandingPageConfig } from '@/types/landing-page';

type Mock = ReturnType<typeof vi.fn>;

type CurationAccordionPreferencePayload = {
    open_items: string[];
    revision: number;
};

type MockSetupLandingPageModalProps = {
    context: 'resource-list' | 'editor-preview' | 'editor-registration';
    isOpen: boolean;
    resource?: {
        id: number;
        doi?: string | null;
        title?: string;
        resourcetypegeneral?: string;
    };
    onClose?: () => void;
    onSuccess?: (landingPage?: LandingPageConfig | null, preopenedPreviewWindow?: Window | null) => void;
    onDirtyChange?: (dirty: boolean) => void;
    openPreviewOnSuccess?: boolean;
};

const { mockRouterPut, mockRouterVisit, mockRouterReplace, mockRouterOn, mockSetupLandingPageModal, mockUsePageProps } = vi.hoisted(() => ({
    mockRouterPut: vi.fn(),
    mockRouterVisit: vi.fn().mockImplementation((_url: string, options?: { onSuccess?: () => void }) => {
        options?.onSuccess?.();
    }),
    mockRouterReplace: vi.fn(),
    mockRouterOn: vi.fn(() => vi.fn()),
    mockSetupLandingPageModal: vi.fn(),
    mockUsePageProps: vi.fn((): Record<string, unknown> => ({
        curationAccordionOpenItems: null as string[] | null,
        curationAccordionRevision: null as number | null,
    })),
}));

vi.mock('@inertiajs/react', () => ({
    router: {
        visit: mockRouterVisit,
        replace: mockRouterReplace,
        on: mockRouterOn,
        get: vi.fn(),
        post: vi.fn(),
        put: mockRouterPut,
        reload: vi.fn(),
    },
    usePage: () => ({
        url: window.location.pathname + window.location.search,
        props: mockUsePageProps(),
    }),
}));

vi.mock('axios');
vi.mock('@/components/landing-pages/modals/SetupLandingPageModal', () => ({
    hasStoredLandingPageDraft: (resourceId: number) => window.sessionStorage.getItem(`setup-landing-page-modal:draft:${resourceId}`) !== null,
    default: (props: MockSetupLandingPageModalProps) => {
        mockSetupLandingPageModal(props);

        if (!props.isOpen) {
            return null;
        }

        return <div data-testid="setup-landing-page-modal" />;
    },
}));
vi.mock('sonner', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        warning: vi.fn(),
    },
}));

import { settleRender } from '@tests/vitest/helpers/settled-render';

import { getTagifyInstance, type TagifyEnabledInput } from '../../../tagify-helpers';

const render = settleRender(rawRender);

const { createTagifyMock } = await vi.hoisted(() => import('@test-helpers/tagify-mock'));
vi.mock('@yaireo/tagify', () => createTagifyMock());

vi.mock('@/hooks/use-ror-affiliations', () => ({
    useRorAffiliations: vi.fn().mockReturnValue({
        suggestions: [],
        isLoading: false,
        error: null,
    }),
}));

const originalFetch = global.fetch;
const createJsonResponse = (body: unknown, init: ResponseInit = {}): Response => {
    const headers = new Headers(init.headers);

    if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
    }

    return new Response(JSON.stringify(body), {
        ...init,
        headers,
    });
};
const createDeferred = <T,>() => {
    let resolvePromise!: (value: T | PromiseLike<T>) => void;
    let rejectPromise!: (reason?: unknown) => void;

    const promise = new Promise<T>((resolve, reject) => {
        resolvePromise = resolve;
        rejectPromise = reject;
    });

    return {
        promise,
        resolve: resolvePromise,
        reject: rejectPromise,
    };
};
const thesauriAvailabilityResponse = {
    science_keywords: { available: true },
    platforms: { available: true },
    instruments: { available: true },
    chronostratigraphy: { available: true },
    gemet: { available: true },
    analytical_methods: { available: true },
    euroscivoc: { available: true },
    msl_laboratories: { available: true },
};
const citationVocabulariesResponse = {
    resourceTypes: [],
    relationTypes: [],
    contributorTypes: [],
};
const createDefaultFetchResponse = (url: string): Promise<Response> => {
    if (url.includes('/api/v1/vocabularies/pid-availability')) {
        return Promise.resolve(
            createJsonResponse({
                pid4inst: { available: true },
                ror: { available: true },
            }),
        );
    }

    if (url.includes('/api/v1/vocabularies/thesauri-availability')) {
        return Promise.resolve(createJsonResponse(thesauriAvailabilityResponse));
    }

    if (url.includes('/related-items/vocabularies')) {
        return Promise.resolve(createJsonResponse(citationVocabulariesResponse));
    }

    if (/\/resources\/\d+\/related-items(?:\/.*)?$/.test(url)) {
        return Promise.resolve(createJsonResponse({ data: [] }));
    }

    if (url.includes('/vocabularies/msl-laboratories')) {
        return Promise.resolve(
            createJsonResponse({
                version: '1.1',
                lastUpdated: '2026-07-21T12:00:00+00:00',
                total: 0,
                data: [],
            }),
        );
    }

    if (url.includes('/vocabularies/msl')) {
        return Promise.resolve(createJsonResponse([]));
    }

    if (url.includes('/vocabularies/')) {
        return Promise.resolve(createJsonResponse({ data: [] }));
    }

    return Promise.resolve(createJsonResponse([]));
};

// Helper Functions
const clearXsrfCookie = () => {
    document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
};

const ensureAuthorsOpen = async (user: ReturnType<typeof userEvent.setup>) => {
    // Use getAllByRole and filter to avoid matching "Import authors from CSV" button
    const buttons = screen.getAllByRole('button', { name: /Authors/i });
    const authorsTrigger = buttons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
    if (!authorsTrigger) throw new Error('Authors accordion trigger not found');
    if (authorsTrigger.getAttribute('aria-expanded') === 'false') {
        await user.click(authorsTrigger);
    }
};

const ensureContributorsOpen = async (user: ReturnType<typeof userEvent.setup>) => {
    // Use getAllByRole and filter to avoid matching "Import contributors from CSV" button
    const buttons = screen.getAllByRole('button', { name: /Contributors/i });
    const contributorsTrigger = buttons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
    if (!contributorsTrigger) throw new Error('Contributors accordion trigger not found');
    if (contributorsTrigger.getAttribute('aria-expanded') === 'false') {
        await user.click(contributorsTrigger);
    }
};

const ensureFreeKeywordsOpen = async (user: ReturnType<typeof userEvent.setup>) => {
    // Use getAllByRole and filter to find the accordion trigger (not the help button)
    const buttons = screen.getAllByRole('button', { name: /Free Keywords/i });
    const freeKeywordsTrigger = buttons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
    if (!freeKeywordsTrigger) throw new Error('Free Keywords accordion trigger not found');
    if (freeKeywordsTrigger.getAttribute('aria-expanded') === 'false') {
        await user.click(freeKeywordsTrigger);
    }
};

const ensureControlledVocabulariesOpen = async (user: ReturnType<typeof userEvent.setup>) => {
    // Use getAllByRole and filter to find the accordion trigger (not the help button)
    const buttons = screen.getAllByRole('button', { name: /Controlled Vocabularies/i });
    const controlledVocabTrigger = buttons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
    if (!controlledVocabTrigger) throw new Error('Controlled Vocabularies accordion trigger not found');
    if (controlledVocabTrigger.getAttribute('aria-expanded') === 'false') {
        await user.click(controlledVocabTrigger);
    }
};

const ensureDatesOpen = async (user: ReturnType<typeof userEvent.setup>) => {
    // Use getAllByRole and filter to find the accordion trigger (not the help button)
    const buttons = screen.getAllByRole('button', { name: /Dates/i });
    const datesTrigger = buttons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
    if (!datesTrigger) throw new Error('Dates accordion trigger not found');
    if (datesTrigger.getAttribute('aria-expanded') === 'false') {
        await user.click(datesTrigger);
    }
    return datesTrigger;
};

const ensureRelatedWorkOpen = async (user: ReturnType<typeof userEvent.setup>) => {
    const buttons = screen.getAllByRole('button', { name: /Related Work/i });
    const relatedWorkTrigger = buttons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
    if (!relatedWorkTrigger) throw new Error('Related Work accordion trigger not found');
    if (relatedWorkTrigger.getAttribute('aria-expanded') === 'false') {
        await user.click(relatedWorkTrigger);
    }
    return relatedWorkTrigger;
};

// Helper to get accordion trigger by section name
const getAccordionTrigger = (sectionName: RegExp | string): HTMLElement => {
    const buttons = screen.getAllByRole('button', { name: sectionName });
    const trigger = buttons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
    if (!trigger) throw new Error(`Accordion trigger for "${sectionName}" not found`);
    return trigger;
};

const getResourceInfoSection = (): HTMLElement => screen.getByTestId('resource-info-section');

// Helper to get author scope - assumes authors section is already open and has at least one author
const getAuthorScope = async () => {
    const group = await screen.findByTestId('author-entries-group');
    return within(group);
};

async function pasteText(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, value: string) {
    await user.click(field);
    await user.paste(value);
}

const fillRequiredContributor = async (
    user: ReturnType<typeof userEvent.setup>,
    { lastName = 'Helper', role = contributorPersonRoles[0]?.name ?? 'Researcher' }: { lastName?: string; role?: string } = {},
) => {
    await ensureContributorsOpen(user);

    // Check if we need to add the first contributor
    const addFirstContributorButton = screen.queryByRole('button', { name: /Add [Ff]irst [Cc]ontributor/i });
    if (addFirstContributorButton) {
        await user.click(addFirstContributorButton);
    }

    const roleInput = (await screen.findByTestId('contributor-0-roles-input')) as TagifyEnabledInput;

    await waitFor(() => {
        expect(roleInput.tagify).toBeTruthy();
    });

    const roleTagify = getTagifyInstance(roleInput);

    await act(async () => {
        roleTagify.addTags([role], true, false);
    });

    const contributorSection = screen.getByRole('region', { name: 'Contributor 1' });
    const lastNameInput = within(contributorSection).getByRole('textbox', {
        name: /^Last name/,
    }) as HTMLInputElement;
    if (lastNameInput.value) {
        await user.clear(lastNameInput);
    }
    // These helpers establish fixtures for payload/validation scenarios.
    // Pasting still exercises the real input handler without rendering the
    // entire form once per character; keyboard-specific tests keep typing.
    await pasteText(user, lastNameInput, lastName);
};

const fillRequiredAuthor = async (user: ReturnType<typeof userEvent.setup>, lastName = 'Curator') => {
    await ensureAuthorsOpen(user);

    // Check if we need to add the first author
    const addFirstAuthorButton = screen.queryByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
    if (addFirstAuthorButton) {
        await user.click(addFirstAuthorButton);
    }

    // Wait for the author section to be visible
    const lastNameInput = (await screen.findByRole('textbox', { name: /^Last name/ })) as HTMLInputElement;
    if (lastNameInput.value) {
        await user.clear(lastNameInput);
    }
    await pasteText(user, lastNameInput, lastName);
};

const ensureDescriptionsOpen = async (user: ReturnType<typeof userEvent.setup>) => {
    // Use getAllByRole and filter to find the accordion trigger (not the help button)
    const buttons = screen.getAllByRole('button', { name: /Descriptions/i });
    const descriptionsTrigger = buttons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
    if (!descriptionsTrigger) throw new Error('Descriptions accordion trigger not found');
    if (descriptionsTrigger.getAttribute('aria-expanded') === 'false') {
        await user.click(descriptionsTrigger);
    }
};

const fillRequiredAbstract = async (
    user: ReturnType<typeof userEvent.setup>,
    abstract = 'This is a sufficiently long abstract for the dataset validation flow.',
) => {
    await ensureDescriptionsOpen(user);
    const abstractTextarea = screen.getByRole('textbox', { name: /Abstract/i });
    await pasteText(user, abstractTextarea, abstract);
};

const advanceAccordionPreferenceDebounce = async () => {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(450);
    });
};

beforeAll(() => {
    // Polyfill methods required by Radix UI Select
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
    vi.restoreAllMocks();

    // Reset router mock for each test
    mockRouterPut.mockClear();
    mockRouterVisit.mockClear();
    mockRouterReplace.mockClear();
    mockRouterOn.mockClear();
    mockRouterReplace.mockImplementation((options: { url: string }) => {
        window.history.replaceState(window.history.state, '', options.url);
    });
    window.history.replaceState(window.history.state, '', '/editor');
    window.sessionStorage.clear();
    mockSetupLandingPageModal.mockClear();
    mockRouterVisit.mockImplementation((_url: string, options?: { onSuccess?: () => void }) => {
        options?.onSuccess?.();
    });
    mockUsePageProps.mockReset();
    mockUsePageProps.mockReturnValue({
        curationAccordionOpenItems: null,
        curationAccordionRevision: null,
    });

    (useRorAffiliations as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        suggestions: [],
        isLoading: false,
        error: null,
    });

    // Mock axios.post for form submission - return axios response format
    // Note: Vocabularies are loaded via fetch, not axios
    const mockedAxios = axios as unknown as {
        get: ReturnType<typeof vi.fn>;
        post: ReturnType<typeof vi.fn>;
        put: ReturnType<typeof vi.fn>;
        isAxiosError: (error: unknown) => boolean;
    };

    // Axios response: { data, status, statusText, headers, config, request }
    mockedAxios.post = vi.fn().mockResolvedValue({
        data: { message: 'Success' },
        status: 200,
        statusText: 'OK',
        headers: {},
        config: {},
    });
    mockedAxios.get = vi.fn().mockImplementation((url: string) =>
        Promise.resolve({
            data: url.endsWith('/datacite-status')
                ? { state: 'registered', mode: 'test', can_update: true, can_publish: true, publication: null }
                : { test: ['10.83279'], production: ['10.5880'], test_mode: true },
            status: 200,
        }),
    );
    mockedAxios.put = vi.fn().mockResolvedValue({
        data: undefined,
        status: 204,
        statusText: 'No Content',
        headers: {},
        config: {},
    });
    vi.mocked(toast.error).mockClear();

    // Mock axios.isAxiosError helper - check for truthy isAxiosError flag
    mockedAxios.isAxiosError = (error: unknown) => {
        return error !== null && typeof error === 'object' && 'isAxiosError' in error && !!(error as { isAxiosError?: boolean }).isAxiosError;
    };

    // Keep global.fetch mock for backward compatibility with other parts
    global.fetch = vi.fn((input: RequestInfo | URL) => createDefaultFetchResponse(input.toString()));

    document.head.innerHTML = '<meta name="csrf-token" content="test-csrf-token">';
    clearXsrfCookie();
});

afterAll(() => {
    global.fetch = originalFetch;
});

afterEach(() => {
    document.head.innerHTML = '';
    clearXsrfCookie();
});

const resourceTypes: ResourceType[] = [{ id: 1, name: 'Dataset' }];

const titleTypes: TitleType[] = [
    { id: 1, name: 'Main Title', slug: 'main-title' },
    { id: 2, name: 'Subtitle', slug: 'subtitle' },
    { id: 3, name: 'TranslatedTitle', slug: 'translated-title' },
    { id: 4, name: 'Alternative Title', slug: 'alternative-title' },
];

const licenses: License[] = [
    { id: 1, identifier: 'MIT', name: 'MIT License' },
    { id: 2, identifier: 'Apache-2.0', name: 'Apache License 2.0' },
];

const languages: Language[] = [
    { id: 1, code: 'en', name: 'English' },
    { id: 2, code: 'de', name: 'German' },
    { id: 3, code: 'fr', name: 'French' },
];
const contributorPersonRoles: Role[] = [
    { id: 1, name: 'Researcher', slug: 'researcher' },
    { id: 2, name: 'Editor', slug: 'editor' },
];
const contributorInstitutionRoles: Role[] = [
    { id: 3, name: 'Hosting Institution', slug: 'hosting-institution' },
    { id: 4, name: 'Rights Holder', slug: 'rights-holder' },
];
const authorRoles: Role[] = [{ id: 5, name: 'Author', slug: 'author' }];

const dateTypes: DateType[] = [
    { id: 1, name: 'Accepted', slug: 'Accepted', description: 'The date that the publisher accepted the resource.' },
    { id: 2, name: 'Available', slug: 'Available', description: 'The date the resource is made publicly available.' },
    { id: 3, name: 'Collected', slug: 'Collected', description: 'The date the resource content was collected.' },
    { id: 4, name: 'Copyrighted', slug: 'Copyrighted', description: 'The date the resource receives a copyrighted status.' },
    { id: 5, name: 'Issued', slug: 'Issued', description: 'The date the resource is published or distributed.' },
    { id: 6, name: 'Other', slug: 'Other', description: 'Other date type.' },
    { id: 7, name: 'Submitted', slug: 'Submitted', description: 'The date the creator submits the resource to the publisher.' },
    { id: 8, name: 'Valid', slug: 'Valid', description: 'The date range during which the dataset is accurate.' },
    { id: 9, name: 'Withdrawn', slug: 'Withdrawn', description: 'The date the resource is removed.' },
    { id: 10, name: 'Created', slug: 'Created', description: 'The date the resource was created.' },
    { id: 11, name: 'Updated', slug: 'Updated', description: 'The date the resource metadata was updated.' },
    { id: 12, name: 'Coverage', slug: 'Coverage', description: 'Temporal coverage for the resource.' },
];

const descriptionTypes: DescriptionType[] = [
    { id: 1, name: 'Abstract', slug: 'Abstract' },
    { id: 2, name: 'Methods', slug: 'Methods' },
    { id: 3, name: 'SeriesInformation', slug: 'SeriesInformation' },
    { id: 4, name: 'TableOfContents', slug: 'TableOfContents' },
    { id: 5, name: 'TechnicalInfo', slug: 'TechnicalInfo' },
    { id: 6, name: 'Other', slug: 'Other' },
];

const availableCommunities = [{ id: 1, name: 'Test Community' }];

const renderDataCiteForm = async (props: Partial<DataCiteFormProps> = {}) =>
    await render(
        <DataCiteForm
            resourceTypes={resourceTypes}
            titleTypes={titleTypes}
            dateTypes={dateTypes}
            licenses={licenses}
            languages={languages}
            contributorPersonRoles={contributorPersonRoles}
            contributorInstitutionRoles={contributorInstitutionRoles}
            authorRoles={authorRoles}
            descriptionTypes={descriptionTypes}
            googleMapsApiKey="test-api-key"
            {...props}
        />,
    );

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

const getSaveAxiosCall = () => {
    const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
    const axiosPostMock = mockedAxios.post;

    if (!axiosPostMock || !axiosPostMock.mock) {
        return null;
    }

    // Find all POST calls to /editor/resources
    const saveCalls = axiosPostMock.mock.calls.map((call, index) => ({ call, index })).filter(({ call }) => call[0] === '/editor/resources');

    // Validate: exactly zero or one save call expected in most tests
    if (saveCalls.length === 0) {
        return null;
    }

    if (saveCalls.length > 1) {
        throw new Error(
            `Expected at most one save call, but found ${saveCalls.length}. ` + `This might indicate a test issue or unintended form submissions.`,
        );
    }

    // Return in fetch-compatible format: [url, options]
    // axios.post(url, data, config) -> [url, { body, headers, method, credentials }]
    const call = axiosPostMock.mock.calls[saveCalls[0].index];
    const [url, data, config] = call;

    return [
        url,
        {
            body: JSON.stringify(data),
            headers: config?.headers || {},
            method: 'POST',
            credentials: 'same-origin',
        },
    ];
};

export {
    advanceAccordionPreferenceDebounce,
    authorRoles,
    availableCommunities,
    axios,
    canAddLicense,
    canAddTitle,
    contributorInstitutionRoles,
    contributorPersonRoles,
    createDefaultFetchResponse,
    createDeferred,
    createJsonResponse,
    createPreopenedPreviewWindow,
    type CurationAccordionPreferencePayload,
    DataCiteForm,
    type DataCiteFormProps,
    dateTypes,
    descriptionTypes,
    ensureAuthorsOpen,
    ensureContributorsOpen,
    ensureControlledVocabulariesOpen,
    ensureDatesOpen,
    ensureFreeKeywordsOpen,
    ensureRelatedWorkOpen,
    feedback,
    fillRequiredAbstract,
    fillRequiredAuthor,
    fillRequiredContributor,
    getAccordionTrigger,
    getAuthorScope,
    getResourceInfoSection,
    getSaveAxiosCall,
    languages,
    licenses,
    type Mock,
    mockRouterPut,
    mockRouterReplace,
    mockRouterVisit,
    mockSetupLandingPageModal,
    type MockSetupLandingPageModalProps,
    mockUsePageProps,
    pasteText,
    render,
    renderDataCiteForm,
    resourceTypes,
    thesauriAvailabilityResponse,
    titleTypes,
    toast,
    useRorAffiliations,
};

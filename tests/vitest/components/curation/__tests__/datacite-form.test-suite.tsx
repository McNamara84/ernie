import '@testing-library/jest-dom/vitest';

import userEvent from '@testing-library/user-event';
import { act, fireEvent, render as rawRender, screen, waitFor, within } from '@tests/vitest/utils/render';
import axios from 'axios';
import { toast } from 'sonner';
import { describe as vitestDescribe, it as vitestIt } from 'vitest';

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
vi.mock('@/hooks/use-ror-affiliations');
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

type TestRegistration = (...args: unknown[]) => unknown;

// This suite takes several minutes when one worker executes all tests serially. The six
// lightweight *.part-*.test.tsx entrypoints load it with a different shard number so
// Vitest can schedule the work across workers and CI shards. Direct tests are distributed
// individually; nested describe blocks stay intact to preserve their hooks and isolation.
// Importing this module without shard variables retains the original single-file behavior.
const resolveDataCiteTestShard = (): readonly [number, number] => {
    const shardValue = process.env.VITEST_DATACITE_TEST_SHARD;
    const shardCountValue = process.env.VITEST_DATACITE_TEST_SHARD_COUNT;

    if (shardValue === undefined && shardCountValue === undefined) {
        return [1, 1];
    }

    if (shardValue === undefined || shardCountValue === undefined) {
        throw new Error('VITEST_DATACITE_TEST_SHARD and VITEST_DATACITE_TEST_SHARD_COUNT must be set together.');
    }

    const shard = Number(shardValue);
    const shardCount = Number(shardCountValue);

    if (!Number.isSafeInteger(shard) || shard <= 0 || !Number.isSafeInteger(shardCount) || shardCount <= 0) {
        throw new Error('DataCite test shard and shard count must be positive integers.');
    }

    if (shard > shardCount) {
        throw new Error(`DataCite test shard ${shard} cannot exceed shard count ${shardCount}.`);
    }

    return [shard, shardCount];
};

const [dataCiteTestShard, dataCiteTestShardCount] = resolveDataCiteTestShard();
let dataCiteTestIndex = 0;
let suiteDepth = 0;
let assignedSuiteDepth = 0;

const isAssignedShard = () => {
    const assignedShard = (dataCiteTestIndex++ % dataCiteTestShardCount) + 1;

    return assignedShard === dataCiteTestShard;
};

const registerTestInAssignedShard =
    (register: TestRegistration): TestRegistration =>
    (...args: unknown[]) => {
        if (assignedSuiteDepth > 0 || isAssignedShard()) {
            return register(...args);
        }

        return undefined;
    };

const wrapSuiteHandler = (args: unknown[], assigned: boolean): unknown[] => {
    const wrappedArgs = [...args];
    const handlerIndex = wrappedArgs.length - 1;
    const handler = wrappedArgs[handlerIndex] as TestRegistration;

    wrappedArgs[handlerIndex] = (...handlerArgs: unknown[]) => {
        suiteDepth++;
        assignedSuiteDepth += assigned ? 1 : 0;

        try {
            return handler(...handlerArgs);
        } finally {
            assignedSuiteDepth -= assigned ? 1 : 0;
            suiteDepth--;
        }
    };

    return wrappedArgs;
};

const describe = ((...args: unknown[]) => {
    if (suiteDepth === 0) {
        return (vitestDescribe as unknown as TestRegistration)(...wrapSuiteHandler(args, false));
    }

    if (assignedSuiteDepth > 0) {
        return (vitestDescribe as unknown as TestRegistration)(...wrapSuiteHandler(args, true));
    }

    if (isAssignedShard()) {
        return (vitestDescribe as unknown as TestRegistration)(...wrapSuiteHandler(args, true));
    }

    return undefined;
}) as typeof vitestDescribe;

const shardedEach = ((...cases: unknown[]) => {
    const register = Reflect.apply(vitestIt.each as unknown as TestRegistration, vitestIt, cases) as TestRegistration;

    return registerTestInAssignedShard(register);
}) as typeof vitestIt.each;

const it = Object.assign(registerTestInAssignedShard(vitestIt as unknown as TestRegistration), vitestIt, {
    each: shardedEach,
    skip: registerTestInAssignedShard(vitestIt.skip as unknown as TestRegistration),
}) as typeof vitestIt;

describe('DataCiteForm', () => {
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
        await user.click(lastNameInput);
        await user.paste(lastName);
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
        await user.click(lastNameInput);
        await user.paste(lastName);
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
        await user.click(abstractTextarea);
        await user.paste(abstract);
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

    const availableDatacenters = [{ id: 1, name: 'Test Datacenter' }];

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

    describe('resource formats and sizes', () => {
        it('uses resource popularity for readable format choices while posting the MIME type', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialTitles: [{ title: 'Readable formats', titleType: 'main-title' }],
                formatUsage: { 'text/csv': 100 },
            });
            const section = getAccordionTrigger(/Format & Size/);
            if (section.getAttribute('aria-expanded') === 'false') await user.click(section);
            await user.click(screen.getByRole('button', { name: 'Add format' }));
            await user.click(screen.getByTestId('format-select-0'));
            const csv = await screen.findByRole('option', { name: 'CSV (text/csv)' });
            expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]).toBe(csv);
            await user.click(csv);
            expect(screen.getByTestId('format-select-0')).toHaveTextContent('CSV');
            await user.click(screen.getByTestId('save-draft-button'));
            expect(axios.post).toHaveBeenCalledWith(
                '/editor/resources/draft',
                expect.objectContaining({ formats: [{ value: 'text/csv' }] }),
                expect.any(Object),
            );
        });

        it('keeps client errors and focus on the second size when the first new row is empty', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialTitles: [{ title: 'Size validation indexes', titleType: 'main-title' }],
                initialContentMetadata: {
                    formats: [],
                    sizes: [
                        { numeric_value: '', unit: '', type: null },
                        { numeric_value: '-2', unit: 'MB', type: null },
                    ],
                    fingerprint: null,
                },
            });
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(screen.getByTestId('size-value-1')).toHaveAttribute('aria-invalid', 'true'));
            expect(screen.getByTestId('size-value-0')).not.toHaveAttribute('aria-invalid', 'true');
            await user.click(within(screen.getByTestId('global-validation-alert')).getByRole('button', { name: /Enter a positive number/ }));
            await waitFor(() => expect(screen.getByTestId('size-value-1')).toHaveFocus());
            expect(axios.post).not.toHaveBeenCalled();
        });

        it('renders compacted server errors on their submitted format and size rows', async () => {
            const user = userEvent.setup();
            vi.mocked(axios.post).mockRejectedValueOnce({
                isAxiosError: true,
                response: {
                    status: 422,
                    data: {
                        errors: { 'formats.0.value': ['Format rejected by server'], 'sizes.0.unit': ['Unit rejected by server'] },
                    },
                },
            });
            await renderDataCiteForm({
                initialTitles: [{ title: 'Server validation indexes', titleType: 'main-title' }],
                initialContentMetadata: {
                    formats: [{ value: '' }, { value: 'text/csv' }],
                    sizes: [
                        { numeric_value: '', unit: '', type: null },
                        { numeric_value: '2', unit: 'MB', type: null },
                    ],
                    fingerprint: null,
                },
            });
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(screen.getByTestId('format-select-1')).toHaveAttribute('aria-invalid', 'true'));
            expect(screen.getByTestId('format-select-0')).not.toHaveAttribute('aria-invalid', 'true');
            expect(screen.getByTestId('size-unit-1')).toHaveAttribute('aria-invalid', 'true');
            expect(screen.getByTestId('size-unit-0')).not.toHaveAttribute('aria-invalid', 'true');
            await user.click(within(screen.getByTestId('global-validation-alert')).getByRole('button', { name: /Unit rejected by server/ }));
            await waitFor(() => expect(screen.getByTestId('size-unit-1')).toHaveFocus());
        });

        it('rebases server error locations when an earlier placeholder is removed while the request is in flight', async () => {
            const user = userEvent.setup();
            const response = createDeferred<never>();
            vi.mocked(axios.post).mockReturnValueOnce(response.promise);
            await renderDataCiteForm({
                initialTitles: [{ title: 'Rows moved during saving', titleType: 'main-title' }],
                initialContentMetadata: { formats: [{ value: '' }, { value: 'text/csv' }], sizes: [], fingerprint: null },
            });
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(1));
            await user.click(screen.getByRole('button', { name: 'Remove format 1' }));
            await act(async () =>
                response.reject({
                    isAxiosError: true,
                    response: {
                        status: 422,
                        data: {
                            errors: { 'formats.0.value': ['Review this MIME type'] },
                        },
                    },
                }),
            );
            await waitFor(() => expect(screen.getByTestId('format-select-0')).toHaveAttribute('aria-invalid', 'true'));
            expect(screen.getByTestId('format-select-0')).toHaveTextContent('CSV');
            expect(screen.queryByTestId('format-select-1')).not.toBeInTheDocument();
        });

        it('pauses autosave for deleted size conflicts until the curator discards the local edit', async () => {
            vi.useFakeTimers();
            const response = createDeferred<{
                data: { resource: { id: number }; contentMetadata: NonNullable<DataCiteFormProps['initialContentMetadata']> };
                status: number;
            }>();
            vi.mocked(axios.post)
                .mockReturnValueOnce(response.promise)
                .mockResolvedValue({ data: { resource: { id: 42 } }, status: 200 });
            const view = await renderDataCiteForm({
                initialResourceId: '42',
                initialResourceType: '1',
                initialTitles: [{ title: 'Conflict autosave', titleType: 'main-title' }],
                initialContentMetadata: {
                    formats: [{ id: 1, value: 'application/x-netcdf' }],
                    sizes: [{ id: 2, numeric_value: '1.0000', unit: 'GB', type: 'Primary Data Size' }],
                    fingerprint: 'a'.repeat(64),
                },
            });
            try {
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Unrelated title edit' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(axios.post).toHaveBeenCalledTimes(1);
                fireEvent.change(screen.getByTestId('size-value-0'), { target: { value: '2' } });
                await act(async () =>
                    response.resolve({
                        data: {
                            resource: { id: 42 },
                            contentMetadata: {
                                formats: [{ id: 3, value: 'application/x-netcdf' }],
                                sizes: [],
                                fingerprint: 'b'.repeat(64),
                            },
                        },
                        status: 200,
                    }),
                );
                expect(screen.getByText(/This entry was removed elsewhere/)).toBeInTheDocument();
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                fireEvent.click(screen.getByTestId('save-draft-button'));
                expect(axios.post).toHaveBeenCalledTimes(1);
                expect(screen.queryByRole('button', { name: 'Keep as new size' })).not.toBeInTheDocument();
                fireEvent.click(screen.getByRole('button', { name: 'Discard local size change' }));
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(axios.post).toHaveBeenCalledTimes(2);
                expect(vi.mocked(axios.post).mock.calls[1][1]).toMatchObject({
                    formats: [{ id: 3, value: 'application/x-netcdf' }],
                    sizes: [],
                    contentMetadataFingerprint: 'b'.repeat(64),
                });
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('saves resource metadata independently of landing-page setup with assistant size meanings', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialResourceType: '1',
                initialTitles: [{ title: 'Assistant metadata', titleType: 'main-title' }],
                initialContentMetadata: {
                    formats: [{ id: 1, value: 'application/x-netcdf' }],
                    sizes: [{ id: 2, numeric_value: '2048.0000', unit: 'bytes', type: 'Uncompressed Primary Data Size', editable: true }],
                    fingerprint: 'a'.repeat(64),
                },
            });
            const section = getAccordionTrigger(/Format & Size/);
            if (section.getAttribute('aria-expanded') === 'false') await user.click(section);
            await user.clear(screen.getByTestId('size-value-0'));
            await user.type(screen.getByTestId('size-value-0'), '4096');
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() =>
                expect(axios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({
                        resourceId: 42,
                        formats: [{ id: 1, value: 'application/x-netcdf' }],
                        sizes: [{ id: 2, numeric_value: '4096', unit: 'bytes', type: 'Uncompressed Primary Data Size' }],
                        contentMetadataFingerprint: 'a'.repeat(64),
                        contentMetadataChanged: true,
                    }),
                    expect.any(Object),
                ),
            );
        });

        it('opens the new section and blocks invalid digital sizes before saving a draft', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialTitles: [{ title: 'Invalid size', titleType: 'main-title' }],
                initialContentMetadata: { formats: [], sizes: [{ numeric_value: '-2', unit: 'MB', type: null }], fingerprint: null },
            });
            const section = getAccordionTrigger(/Format & Size/);
            if (section.getAttribute('aria-expanded') === 'true') await user.click(section);
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(section).toHaveAttribute('aria-expanded', 'true'));
            expect(screen.getByTestId('size-value-0')).toHaveAttribute('aria-invalid', 'true');
            expect(axios.post).not.toHaveBeenCalled();
        });
    });

    describe('unsaved editor changes', () => {
        const unloadIsBlocked = () => {
            const event = new Event('beforeunload', { cancelable: true });
            window.dispatchEvent(event);
            return event.defaultPrevented;
        };

        it.each(['autosave', 'save-draft', 'validate', 'landing-page-preview'] as const)(
            'accepts returned citation labels without a leave warning or a second autosave after %s',
            async (mode) => {
                vi.useFakeTimers();
                const post = vi.mocked(axios.post).mockResolvedValue({
                    data: {
                        resource: { id: 42 },
                        relatedWorkLabels: [
                            { id: 11, citation_label: 'Generated APA citation', citation_label_hash: 'new' },
                            { id: 12, citation_label: 'Concurrent correction', citation_label_hash: 'corrected' },
                        ],
                    },
                });
                const open = vi.spyOn(window, 'open').mockReturnValue(createPreopenedPreviewWindow().previewWindow);
                const view = await renderDataCiteForm({
                    initialResourceId: '42',
                    initialTitles: [{ title: 'Citation changes', titleType: 'main-title' }],
                    initialYear: '2025',
                    initialResourceType: '1',
                    initialLicenses: ['MIT'],
                    initialAuthors: [{ type: 'person', firstName: 'Jane', lastName: 'Doe', isContact: true, email: 'jane@example.org' }],
                    initialDescriptions: [{ type: 'Abstract', description: 'A complete abstract describing this dataset for validation.' }],
                    availableDatacenters,
                    initialDatacenterId: 1,
                    initialLandingPage: {
                        id: 7,
                        is_published: false,
                        status: 'draft',
                        public_url: 'https://example.test/public',
                        preview_url: 'https://example.test/preview',
                    },
                    initialRelatedWorks: [
                        { identifier: '10.1234/one', identifier_type: 'DOI', relation_type: 'Cites', source: 'relation_suggestion_assistant' },
                        { identifier: '10.1234/two', identifier_type: 'DOI', relation_type: 'References', citation_label: 'Earlier text' },
                    ],
                });
                try {
                    const section = screen.getByTestId('related-work-accordion-trigger');
                    if (section.getAttribute('aria-expanded') === 'false') fireEvent.click(section);
                    fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Changed title' } });
                    await act(async () => {
                        if (mode === 'autosave') vi.advanceTimersByTime(60_000);
                        else if (mode === 'validate') fireEvent.click(screen.getByRole('button', { name: /^validate$/i }));
                        else fireEvent.click(screen.getByTestId(mode === 'save-draft' ? 'save-draft-button' : 'show-lp-preview-button'));
                    });
                    expect(post).toHaveBeenCalledTimes(1);
                    expect(post.mock.calls[0][0]).toBe(mode === 'validate' ? '/editor/resources' : '/editor/resources/draft');
                    if (mode !== 'validate') expect(post.mock.calls[0][1]).toMatchObject({ intent: mode });
                    expect(screen.getByDisplayValue('Generated APA citation')).toBeInTheDocument();
                    expect(screen.getByDisplayValue('Concurrent correction')).toBeInTheDocument();
                    expect(unloadIsBlocked()).toBe(false);
                    await act(async () => {
                        vi.advanceTimersByTime(60_000);
                    });
                    expect(post).toHaveBeenCalledTimes(1);
                } finally {
                    open.mockRestore();
                    view.unmount();
                    vi.useRealTimers();
                }
            },
        );

        it('keeps a citation edited during a draft request dirty until that edit is saved', async () => {
            vi.useFakeTimers();
            const saved = (label: string) => ({
                data: { resource: { id: 42 }, relatedWorkLabels: [{ id: 11, citation_label: label, citation_label_hash: 'hash' }] },
            });
            const first = createDeferred<ReturnType<typeof saved>>();
            const post = vi.mocked(axios.post).mockReturnValueOnce(first.promise).mockResolvedValue(saved('Edited while saving'));
            const view = await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'Concurrent edits', titleType: 'main-title' }],
                initialRelatedWorks: [{ identifier: '10.1234/one', identifier_type: 'DOI', relation_type: 'Cites', citation_label: 'Stored label' }],
            });
            try {
                const section = screen.getByTestId('related-work-accordion-trigger');
                if (section.getAttribute('aria-expanded') === 'false') fireEvent.click(section);
                fireEvent.click(screen.getByTestId('save-draft-button'));
                expect(post).toHaveBeenCalledTimes(1);
                fireEvent.change(screen.getByDisplayValue('Stored label'), { target: { value: 'Edited while saving' } });
                await act(async () => first.resolve(saved('Stored label')));
                expect(screen.getByDisplayValue('Edited while saving')).toBeInTheDocument();
                expect(unloadIsBlocked()).toBe(true);
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(post.mock.calls[1][1]).toMatchObject({
                    intent: 'autosave',
                    relatedIdentifiers: [{ id: 11, citationLabel: 'Edited while saving', originalCitationLabelHash: 'hash' }],
                });
                expect(unloadIsBlocked()).toBe(false);
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('drains an in-flight embargo autosave and pauses new writes until release finishes', async () => {
            vi.useFakeTimers();
            const autosave = createDeferred<{ data: { resource: { id: number } }; status: number }>();
            const release = createDeferred<{ data: { synchronized: boolean; message: string } }>();
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post
                .mockReturnValueOnce(autosave.promise)
                .mockReturnValueOnce(release.promise)
                .mockResolvedValue({ data: { resource: { id: 42 } }, status: 200 });
            const view = await renderDataCiteForm({
                initialResourceId: '42',
                initialAccessLevel: 'embargoed',
                initialTitles: [{ title: 'Embargo data', titleType: 'main-title' }],
                initialDates: [{ dateType: 'available', dateMode: 'single', startDate: '2020-01-01', endDate: '' }],
            });
            try {
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'New metadata' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                fireEvent.click(screen.getByRole('button', { name: 'Release data' }));
                fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Release data' }));
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                await act(async () => {
                    autosave.resolve({ data: { resource: { id: 42 } }, status: 200 });
                });
                expect(mockedAxios.post).toHaveBeenNthCalledWith(2, '/resources/42/release-data-embargo');
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Changed during release' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(2);
                expect(screen.getByTestId('save-draft-button')).toBeDisabled();
                await act(async () => {
                    release.resolve({ data: { synchronized: true, message: 'Released' } });
                });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(mockedAxios.post).toHaveBeenNthCalledWith(
                    3,
                    '/editor/resources/draft',
                    expect.objectContaining({ accessLevel: 'open', intent: 'autosave' }),
                    expect.any(Object),
                );
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('warns only while a metadata edit differs from the last saved state', async () => {
            await renderDataCiteForm();
            expect(unloadIsBlocked()).toBe(false);

            fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Unsaved title' } });
            await waitFor(() => expect(unloadIsBlocked()).toBe(true));
            fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: '' } });
            await waitFor(() => expect(unloadIsBlocked()).toBe(false));
        });

        it('treats imported initial metadata as unsaved until the first successful draft save', async () => {
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { resource: { id: 42 } }, status: 201 });
            await renderDataCiteForm({
                initialTitles: [{ title: 'Imported title', titleType: 'main-title' }],
                hasUnpersistedPrefill: true,
            });

            expect(unloadIsBlocked()).toBe(true);
            await userEvent.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(unloadIsBlocked()).toBe(false));
            expect(window.location.search).toBe('?resourceId=42');
        });

        it('keeps changes made during autosave dirty after the older request succeeds', async () => {
            vi.useFakeTimers();
            const response = createDeferred<{ data: { resource: { id: number } }; status: number }>();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockReturnValue(response.promise);
            const view = await renderDataCiteForm();

            try {
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'First title' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ intent: 'autosave', titles: [expect.objectContaining({ title: 'First title' })] }),
                    expect.any(Object),
                );
                expect(unloadIsBlocked()).toBe(true);

                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Newer title' } });
                await act(async () => {
                    response.resolve({ data: { resource: { id: 42 } }, status: 201 });
                });
                expect(window.location.search).toBe('?resourceId=42');
                expect(unloadIsBlocked()).toBe(true);
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('clears the warning after a successful autosave and makes the first draft reloadable', async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { resource: { id: 42 } }, status: 201 });
            const view = await renderDataCiteForm();

            try {
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Autosaved title' } });
                expect(unloadIsBlocked()).toBe(true);
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(window.location.search).toBe('?resourceId=42');
                expect(unloadIsBlocked()).toBe(false);
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('keeps the warning after autosave fails', async () => {
            vi.useFakeTimers();
            const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockRejectedValue(new Error('Network error'));
            const view = await renderDataCiteForm();

            try {
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Unsaved title' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(screen.getByTestId('draft-autosave-status')).toHaveTextContent('Autosave failed');
                expect(unloadIsBlocked()).toBe(true);
            } finally {
                view.unmount();
                vi.useRealTimers();
                consoleError.mockRestore();
            }
        });

        it('does not treat a new draft as saved if autosave omits its resource ID', async () => {
            vi.useFakeTimers();
            const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft autosaved.' }, status: 201 });
            const view = await renderDataCiteForm();

            try {
                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Unsaved title' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(window.location.search).toBe('');
                expect(screen.getByTestId('draft-autosave-status')).toHaveTextContent('Autosave failed');
                expect(unloadIsBlocked()).toBe(true);
            } finally {
                view.unmount();
                vi.useRealTimers();
                consoleError.mockRestore();
            }
        });

        it('warns while Tagify contains uncommitted text and clears after discarding it', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm();
            await ensureFreeKeywordsOpen(user);
            const keywordInput = screen.getByTestId('free-keywords-input') as TagifyEnabledInput;
            const pendingInput = keywordInput.parentElement?.querySelector<HTMLInputElement>('.tagify__input');
            expect(pendingInput).toBeTruthy();

            expect(unloadIsBlocked()).toBe(false);
            fireEvent.input(pendingInput!, { target: { value: 'unfinished keyword' } });
            await waitFor(() => expect(unloadIsBlocked()).toBe(true));
            fireEvent.input(pendingInput!, { target: { value: '' } });
            await waitFor(() => expect(unloadIsBlocked()).toBe(false));
        });

        it('protects a retained landing-page draft even when the setup modal is closed', async () => {
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { resource: { id: 42 } }, status: 200 });
            await renderDataCiteForm({ initialResourceId: '42', initialTitles: [{ title: 'Saved resource', titleType: 'main-title' }] });
            expect(unloadIsBlocked()).toBe(false);

            await userEvent.click(screen.getByTestId('show-lp-preview-button'));
            await waitFor(() => expect(mockSetupLandingPageModal).toHaveBeenCalledWith(expect.objectContaining({ isOpen: true })));
            const modal = mockSetupLandingPageModal.mock.calls.at(-1)?.[0] as MockSetupLandingPageModalProps;
            act(() => modal.onDirtyChange?.(true));
            expect(unloadIsBlocked()).toBe(true);
            act(() => modal.onClose?.());
            expect(unloadIsBlocked()).toBe(true);
        });

        it('clears the landing-page warning after the setup is saved', async () => {
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { resource: { id: 42 } }, status: 200 });
            await renderDataCiteForm({ initialResourceId: '42', initialTitles: [{ title: 'Saved resource', titleType: 'main-title' }] });

            await userEvent.click(screen.getByTestId('show-lp-preview-button'));
            const modal = mockSetupLandingPageModal.mock.calls.at(-1)?.[0] as MockSetupLandingPageModalProps;
            act(() => modal.onDirtyChange?.(true));
            expect(unloadIsBlocked()).toBe(true);
            await act(async () => modal.onSuccess?.(null));
            expect(unloadIsBlocked()).toBe(false);
        });

        it('restores the landing-page warning from session storage for an existing resource', async () => {
            window.sessionStorage.setItem('setup-landing-page-modal:draft:42', '{"template":"default_gfz"}');
            await renderDataCiteForm({ initialResourceId: '42' });
            expect(unloadIsBlocked()).toBe(true);
        });
    });

    describe('ROR input save guards', () => {
        const rorInitialValues = {
            initialTitles: [{ title: 'ROR draft', titleType: 'main-title' }],
            initialFundingReferences: [
                {
                    id: 'ror-funder',
                    funderName: 'Existing Funder',
                    funderIdentifier: '',
                    funderIdentifierType: null,
                    awardNumber: '',
                    awardUri: '',
                    awardTitle: '',
                    isExpanded: false,
                },
            ],
        };
        for (const action of ['save-draft-button', 'save-resource-button', 'show-lp-preview-button', 'datacite-action-button']) {
            it(`blocks ${action} while a ROR input is unconfirmed`, async () => {
                mockUsePageProps.mockReturnValue({ auth: { user: { can_register_doi: true } } });
                await renderDataCiteForm(rorInitialValues);
                const trigger = getAccordionTrigger(/Funding References/i);
                if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
                fireEvent.change(screen.getByLabelText(/Funder Name/), { target: { value: 'Unknown (012345678)' } });
                fireEvent.click(screen.getByTestId(action));
                expect(await screen.findByText('Please finish the institution or funder input before saving.')).toBeInTheDocument();
                expect(axios.post).not.toHaveBeenCalled();
                expect(mockSetupLandingPageModal).not.toHaveBeenCalledWith(expect.objectContaining({ isOpen: true }));
            });
        }
        it('pauses autosave for a pending ROR and resumes after explicitly choosing an unlinked name', async () => {
            vi.mocked(axios.post).mockResolvedValue({ data: { resource: { id: 42 } }, status: 201 });

            vi.useFakeTimers();
            const view = await renderDataCiteForm(rorInitialValues);
            try {
                const trigger = getAccordionTrigger(/Funding References/i);
                if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
                fireEvent.change(screen.getByLabelText(/Funder Name/), { target: { value: 'Unknown (012345678)' } });
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(60_000);
                });
                expect(axios.post).not.toHaveBeenCalled();
                expect(screen.getByTestId('draft-autosave-status')).toHaveTextContent('Autosave paused');
                fireEvent.click(screen.getByText('Use name without ROR ID'));
                await act(async () => {
                    await vi.advanceTimersByTimeAsync(60_000);
                });
                expect(axios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({
                        intent: 'autosave',
                        fundingReferences: [expect.objectContaining({ funderName: 'Unknown', funderIdentifier: '', funderIdentifierType: null })],
                    }),
                    expect.anything(),
                );
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });
        it('removes a pending ROR guard when its funding entry is deleted', async () => {
            await renderDataCiteForm(rorInitialValues);
            const trigger = getAccordionTrigger(/Funding References/i);
            if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
            fireEvent.change(screen.getByLabelText(/Funder Name/), { target: { value: '012345678' } });
            fireEvent.click(screen.getByRole('button', { name: 'Remove funding 1' }));
            fireEvent.click(screen.getByTestId('save-draft-button'));
            await waitFor(() =>
                expect(axios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ fundingReferences: [] }),
                    expect.anything(),
                ),
            );
        });
    });

    describe('metadata upload when creating a resource', () => {
        it('shows the upload group only for a new editor session', async () => {
            const { unmount } = await renderDataCiteForm();
            expect(screen.getByTestId('editor-metadata-upload')).toBeInTheDocument();
            unmount();
            await renderDataCiteForm({ initialResourceId: '42' });
            expect(screen.queryByTestId('editor-metadata-upload')).not.toBeInTheDocument();
        });

        it('hides the upload group after saving the first draft', async () => {
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 201 });
            await renderDataCiteForm({ initialTitles: [{ title: 'New dataset', titleType: 'main-title' }] });
            expect(screen.getByTestId('editor-metadata-upload')).toBeInTheDocument();

            await userEvent.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => expect(screen.queryByTestId('editor-metadata-upload')).not.toBeInTheDocument());
            expect(mockedAxios.post).toHaveBeenCalledWith(
                '/editor/resources/draft',
                expect.objectContaining({ intent: 'save-draft' }),
                expect.any(Object),
            );
        });

        it('hides the upload group when autosave creates the first draft', async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft autosaved.', resource: { id: 42 } }, status: 201 });
            const view = await renderDataCiteForm({ initialTitles: [{ title: 'New dataset', titleType: 'main-title' }] });

            try {
                expect(screen.getByTestId('editor-metadata-upload')).toBeInTheDocument();
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });
                await act(async () => {
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockedAxios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ intent: 'autosave' }),
                    expect.any(Object),
                );
                expect(screen.queryByTestId('editor-metadata-upload')).not.toBeInTheDocument();
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('blocks metadata upload while the first draft autosave is in flight', async () => {
            vi.useFakeTimers();
            const autosaveResponse = createDeferred<{ data: { resource: { id: number } }; status: number }>();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockReturnValue(autosaveResponse.promise);
            const fetchMock = vi.fn((input: RequestInfo | URL) => createDefaultFetchResponse(input.toString()));
            global.fetch = fetchMock;
            const view = await renderDataCiteForm({ initialTitles: [{ title: 'New dataset', titleType: 'main-title' }] });

            try {
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ intent: 'autosave' }),
                    expect.any(Object),
                );
                const upload = screen.getByTestId('editor-metadata-file-input');
                expect(upload).toBeDisabled();
                fireEvent.change(upload, { target: { files: [new File(['xml'], 'import.xml')] } });
                expect(fetchMock.mock.calls.some(([url]) => url.toString().includes('/editor/upload-'))).toBe(false);

                await act(async () => {
                    autosaveResponse.resolve({ data: { resource: { id: 42 } }, status: 201 });
                });
                expect(screen.queryByTestId('editor-metadata-upload')).not.toBeInTheDocument();
                expect(fetchMock.mock.calls.some(([url]) => url.toString().includes('/editor/upload-'))).toBe(false);
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('keeps imported citations in the first autosave when upload starts first', async () => {
            vi.useFakeTimers();
            const uploadResponse = createDeferred<Response>();
            global.fetch = vi.fn((input: RequestInfo | URL) =>
                input.toString().includes('/editor/upload-') ? uploadResponse.promise : createDefaultFetchResponse(input.toString()),
            );
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { resource: { id: 42 } }, status: 201 });
            const view = await renderDataCiteForm({ initialTitles: [{ title: 'New dataset', titleType: 'main-title' }] });
            const relatedItems = [{ related_item_type: 'JournalArticle', relation_type_slug: 'Cites', titles: [{ title: 'Imported citation' }] }];

            try {
                fireEvent.change(screen.getByTestId('editor-metadata-file-input'), { target: { files: [new File(['xml'], 'import.xml')] } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });
                expect(mockedAxios.post).not.toHaveBeenCalled();

                await act(async () => {
                    uploadResponse.resolve(createJsonResponse({ success: true, metadata: { relatedItems } }));
                });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ intent: 'autosave', relatedItems }),
                    expect.any(Object),
                );
                expect(screen.queryByTestId('editor-metadata-upload')).not.toBeInTheDocument();
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('sends imported inline citations only when creating the draft', async () => {
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 201 });
            const relatedItems = [{ related_item_type: 'JournalArticle', relation_type_slug: 'Cites', titles: [{ title: 'Original citation' }] }];
            await renderDataCiteForm({
                initialTitles: [{ title: 'New dataset', titleType: 'main-title' }],
                initialRelatedItems: relatedItems,
            });

            await userEvent.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(1));
            await waitFor(() => expect(screen.queryByTestId('editor-metadata-upload')).not.toBeInTheDocument());
            expect(mockedAxios.post.mock.calls[0][1].relatedItems).toEqual(relatedItems);

            fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Updated dataset' } });
            await userEvent.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(2));
            expect(mockedAxios.post.mock.calls[1][1]).toMatchObject({ resourceId: 42 });
            expect(mockedAxios.post.mock.calls[1][1]).not.toHaveProperty('relatedItems');
        });

        it('leaves REST-managed citations out of later autosaves without an extra unchanged save', async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft autosaved.', resource: { id: 42 } }, status: 201 });
            const relatedItems = [{ related_item_type: 'JournalArticle', relation_type_slug: 'Cites', titles: [{ title: 'Original citation' }] }];
            const view = await renderDataCiteForm({
                initialTitles: [{ title: 'New dataset', titleType: 'main-title' }],
                initialRelatedItems: relatedItems,
            });

            try {
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });
                await act(async () => {
                    await Promise.resolve();
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(mockedAxios.post.mock.calls[0][1].relatedItems).toEqual(relatedItems);

                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);

                fireEvent.change(screen.getByTestId('main-title-input'), { target: { value: 'Updated dataset' } });
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });
                await act(async () => {
                    await Promise.resolve();
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(2);
                expect(mockedAxios.post.mock.calls[1][1]).toMatchObject({ intent: 'autosave', resourceId: 42 });
                expect(mockedAxios.post.mock.calls[1][1]).not.toHaveProperty('relatedItems');
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('disables persistence actions until an upload has finished merging', async () => {
            const uploadResponse = createDeferred<Response>();
            global.fetch = vi.fn((input: RequestInfo | URL) =>
                input.toString().includes('/editor/upload-') ? uploadResponse.promise : createDefaultFetchResponse(input.toString()),
            );
            mockUsePageProps.mockReturnValue({
                auth: { user: { can_register_doi: true } },
                curationAccordionOpenItems: null,
                curationAccordionRevision: null,
            });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 201 });
            await renderDataCiteForm({ initialTitles: [{ title: 'Entered title', titleType: 'main-title' }] });

            fireEvent.change(screen.getByTestId('editor-metadata-file-input'), { target: { files: [new File(['xml'], 'import.xml')] } });
            await waitFor(() => {
                expect(screen.getByTestId('save-draft-button')).toBeDisabled();
                expect(screen.getByTestId('save-resource-button')).toBeDisabled();
                expect(screen.getByTestId('datacite-action-button')).toBeDisabled();
                expect(screen.getByTestId('show-lp-preview-button')).toBeDisabled();
            });
            fireEvent.submit(screen.getByTestId('save-resource-button').closest('form')!);
            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(mockRouterVisit).not.toHaveBeenCalled();

            await act(async () => {
                uploadResponse.resolve(createJsonResponse({ success: true, metadata: { year: '2025' } }));
            });
            await waitFor(() => expect(screen.getByTestId('save-draft-button')).toBeEnabled());
            await userEvent.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(1));
            expect(mockedAxios.post.mock.calls[0][1]).toMatchObject({ intent: 'save-draft', year: 2025 });
        });

        it('normalizes nullable server defaults before merging an uploaded file', async () => {
            global.fetch = vi.fn((input: RequestInfo | URL) =>
                input.toString().includes('/editor/upload-')
                    ? Promise.resolve(
                          createJsonResponse({ success: true, metadata: { year: '2024', titles: [{ title: 'Imported', titleType: 'main-title' }] } }),
                      )
                    : createDefaultFetchResponse(input.toString()),
            );
            await renderDataCiteForm({
                initialDoi: null as unknown as string,
                initialYear: null as unknown as string,
                initialResourceType: null as unknown as string,
                initialVersion: null as unknown as string,
                initialLanguage: null as unknown as string,
            });

            fireEvent.change(screen.getByTestId('editor-metadata-file-input'), { target: { files: [new File(['xml'], 'metadata.xml')] } });

            await waitFor(() =>
                expect(within(screen.getByTestId('editor-metadata-upload')).getByRole('status')).toHaveTextContent('metadata.xml was added'),
            );
            expect(screen.getByTestId('main-title-input')).toHaveValue('Imported');
            expect(document.querySelector('#year')).toHaveValue(2024);
        });

        it('preserves typed values, fills empty values, and saves unique imported collections', { timeout: 60000 }, async () => {
            const metadata = {
                doi: '10.5880/imported',
                year: '2025',
                resourceType: '99',
                version: '1.0',
                titles: [
                    { title: 'Imported main', titleType: 'main-title' },
                    { title: 'Imported subtitle', titleType: 'subtitle' },
                ],
                authors: [
                    { type: 'person', orcid: '0000-0001', firstName: 'Jane', lastName: 'From XML', email: 'jane@example.test', isContact: true },
                ],
                descriptions: [{ type: 'Abstract', description: 'Imported description' }],
                freeKeywords: ['existing', 'new keyword'],
                relatedItems: [{ relatedItemIdentifier: '10.1000/citation' }],
            };
            global.fetch = vi.fn((input: RequestInfo | URL) =>
                input.toString().includes('/editor/upload-')
                    ? Promise.resolve(createJsonResponse({ success: true, metadata }))
                    : createDefaultFetchResponse(input.toString()),
            );
            await renderDataCiteForm({
                initialDoi: '10.5880/typed',
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Typed main', titleType: 'main-title' }],
                initialAuthors: [{ type: 'person', orcid: '0000-0001', firstName: 'Jane', lastName: 'Typed', email: '', isContact: true }],
                initialFreeKeywords: ['existing'],
            });

            const upload = screen.getByTestId('editor-metadata-file-input');
            fireEvent.change(upload, { target: { files: [new File(['xml'], 'first.xml')] } });
            await waitFor(() =>
                expect(within(screen.getByTestId('editor-metadata-upload')).getByRole('status')).toHaveTextContent('first.xml was added'),
            );
            fireEvent.change(upload, { target: { files: [new File(['json'], 'second.json')] } });
            await waitFor(() =>
                expect(within(screen.getByTestId('editor-metadata-upload')).getByRole('status')).toHaveTextContent('second.json was added'),
            );

            await userEvent.click(screen.getByTestId('save-draft-button'));
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledWith('/editor/resources/draft', expect.any(Object), expect.any(Object)));
            const payload = mockedAxios.post.mock.calls.find(([url]) => url === '/editor/resources/draft')?.[1];
            expect(payload).toMatchObject({ doi: '10.5880/typed', year: 2024, resourceType: 1, version: '1.0' });
            expect(payload.titles).toEqual([
                { title: 'Typed main', titleType: 'main-title', language: null },
                { title: 'Imported subtitle', titleType: 'subtitle', language: null },
            ]);
            expect(payload.authors).toHaveLength(1);
            expect(payload.authors[0]).toMatchObject({ lastName: 'Typed', email: 'jane@example.test' });
            expect(payload.freeKeywords).toEqual(['existing', 'new keyword']);
            expect(payload.descriptions).toEqual(expect.arrayContaining([expect.objectContaining({ description: 'Imported description' })]));
            expect(payload.relatedItems).toEqual([{ relatedItemIdentifier: '10.1000/citation' }]);
        });

        it('saves unknown imported rights as raw metadata and ignores unsupported languages', { timeout: 60000 }, async () => {
            const right = {
                rights: 'Local reuse terms',
                rightsIdentifier: 'LOCAL-2025',
                rightsIdentifierScheme: 'Institution',
                rightsUri: 'https://example.test/rights/local',
            };
            global.fetch = vi.fn((input: RequestInfo | URL) =>
                input.toString().includes('/editor/upload-')
                    ? Promise.resolve(
                          createJsonResponse({
                              success: true,
                              metadata: {
                                  titles: [{ title: 'Imported title', titleType: 'main-title' }],
                                  language: 'xx-UNCONFIGURED',
                                  licenses: ['LOCAL-2025'],
                                  rawRights: [right],
                              },
                          }),
                      )
                    : createDefaultFetchResponse(input.toString()),
            );
            await renderDataCiteForm();
            fireEvent.change(screen.getByTestId('editor-metadata-file-input'), { target: { files: [new File(['json'], 'rights.json')] } });
            await waitFor(() =>
                expect(within(screen.getByTestId('editor-metadata-upload')).getByRole('status')).toHaveTextContent('rights.json was added'),
            );

            await userEvent.click(screen.getByTestId('save-draft-button'));
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledWith('/editor/resources/draft', expect.any(Object), expect.any(Object)));
            const payload = mockedAxios.post.mock.calls.find(([url]) => url === '/editor/resources/draft')?.[1];
            expect(payload.language).toBe('');
            expect(payload.licenses).toEqual([]);
            expect(payload.customLicenses).toEqual([]);
            expect(payload.rawRights).toEqual([{ ...right, sourceResourceRightId: null }]);
        });
    });

    describe('Floating editor actions (Issue #969)', () => {
        it('keeps the editor action buttons in a fixed bottom-right action cluster', async () => {
            await renderDataCiteForm();

            const floatingActions = screen.getByTestId('editor-floating-actions');
            const floatingPanel = screen.getByTestId('editor-floating-actions-panel');
            const form = floatingActions.closest('form');

            expect(form).toHaveClass('pb-36');
            expect(form).toHaveClass('sm:pb-28');
            expect(form).toHaveClass('lg:pb-24');
            expect(floatingActions).toHaveClass('fixed');
            expect(floatingActions).toHaveClass('right-2');
            expect(floatingActions).toHaveClass('bottom-2');
            expect(floatingActions).toHaveClass('z-40');
            expect(floatingActions).toHaveClass('lg:right-6');
            expect(floatingActions).toHaveClass('lg:bottom-6');
            expect(floatingPanel).toHaveClass('flex');
            expect(floatingPanel).toHaveClass('flex-wrap');
            expect(floatingPanel).toHaveClass('justify-end');

            expect(screen.getAllByTestId('save-draft-button')).toHaveLength(1);
            expect(screen.getAllByTestId('show-lp-preview-button')).toHaveLength(1);
            expect(screen.getAllByTestId('save-resource-button')).toHaveLength(1);
        });

        it('opens editor action guidance in a new tab so unsaved form values remain available', async () => {
            mockUsePageProps.mockReturnValue({
                auth: { user: { can_register_doi: true } },
                curationAccordionOpenItems: null,
                curationAccordionRevision: null,
            });

            const { unmount } = await renderDataCiteForm();
            const draftActions = within(screen.getByTestId('editor-floating-actions'));
            const validateHelp = draftActions.getByRole('link', { name: 'Details (opens in a new tab)' });
            const registerHelp = draftActions.getByRole('link', { name: 'What happens? (opens in a new tab)' });

            expect(validateHelp).toHaveAttribute('href', '/docs?tab=datasets&section=editor-validate');
            expect(registerHelp).toHaveAttribute('href', '/docs?tab=datasets&section=editor-register');
            for (const link of [validateHelp, registerHelp]) {
                expect(link).toHaveAttribute('target', '_blank');
                expect(link).toHaveAttribute('rel', 'noopener noreferrer');
            }

            unmount();
            await renderDataCiteForm({
                initialDoi: '10.5880/existing.001',
                initialPublicStatus: 'published',
                initialLandingPage: {
                    id: 7,
                    is_published: true,
                    status: 'published',
                    public_url: 'https://example.test/page',
                    preview_url: null,
                    external_url: null,
                },
            });
            const updateHelp = within(screen.getByTestId('editor-floating-actions')).getByRole('link', {
                name: 'What happens? (opens in a new tab)',
            });
            expect(updateHelp).toHaveAttribute('href', '/docs?tab=datasets&section=editor-update-metadata');
            expect(updateHelp).toHaveAttribute('target', '_blank');
            expect(updateHelp).toHaveAttribute('rel', 'noopener noreferrer');
        });

        it('uses transparent small-screen idle state with hover, focus, and touch reveal fallbacks', async () => {
            await renderDataCiteForm();

            const floatingPanel = screen.getByTestId('editor-floating-actions-panel');

            expect(floatingPanel).toHaveClass('opacity-20');
            expect(floatingPanel).toHaveClass('group-hover:opacity-100');
            expect(floatingPanel).toHaveClass('hover:opacity-100');
            expect(floatingPanel).toHaveClass('focus-within:opacity-100');
            expect(floatingPanel).toHaveClass('lg:opacity-100');
            expect(floatingPanel.className).toContain('[@media(hover:none)]:opacity-100');
        });

        it('keeps actions compact and preserves form submit semantics', async () => {
            await renderDataCiteForm();

            const draftButton = screen.getByTestId('save-draft-button');
            const previewButton = screen.getByTestId('show-lp-preview-button');
            const saveButton = screen.getByTestId('save-resource-button');
            const form = screen.getByTestId('editor-floating-actions').closest('form');

            for (const button of [draftButton, previewButton, saveButton]) {
                expect(button).toHaveClass('h-8');
                expect(button).toHaveClass('px-3');
                expect(button).toHaveClass('text-xs');
                expect(button).toHaveClass('sm:h-9');
                expect(button).toHaveClass('sm:px-4');
                expect(button).toHaveClass('sm:text-sm');
                expect(button.closest('form')).toBe(form);
            }

            expect(saveButton).toHaveAttribute('type', 'submit');
        });

        it('only makes action tooltip wrappers tabbable while their disabled tooltip is available', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm();

            const draftButton = screen.getByTestId('save-draft-button');
            const previewButton = screen.getByTestId('show-lp-preview-button');
            const saveButton = screen.getByTestId('save-resource-button');

            expect(draftButton.parentElement).toHaveAttribute('tabindex', '0');
            expect(previewButton.parentElement).toHaveAttribute('tabindex', '0');
            expect(saveButton).toBeEnabled();
            expect(saveButton.parentElement).not.toHaveAttribute('tabindex');

            await user.type(screen.getByRole('textbox', { name: /Title/ }), 'Keyboard Friendly Dataset');

            expect(draftButton).toBeEnabled();
            expect(previewButton).toBeEnabled();
            expect(draftButton.parentElement).not.toHaveAttribute('tabindex');
            expect(previewButton.parentElement).not.toHaveAttribute('tabindex');
        });

        it('keeps the Save & Validate wrapper tabbable only for the legacy-keywords tooltip state', async () => {
            await renderDataCiteForm({
                initialTitles: [{ title: 'Legacy Keyword Dataset', titleType: 'main-title' }],
                initialGcmdKeywords: [
                    {
                        id: 'legacy-msl-keyword',
                        path: 'MSL > Legacy Keyword',
                        text: 'Legacy Keyword',
                        scheme: 'MSL',
                        isLegacy: 'true',
                    },
                ],
            });

            const saveButton = screen.getByTestId('save-resource-button');

            expect(saveButton).toBeDisabled();
            expect(saveButton.parentElement).toHaveAttribute('tabindex', '0');
        });
    });
    describe('Consolidated form section headers', () => {
        it('renders Resource Information as a permanently visible non-collapsible section', async () => {
            await renderDataCiteForm();

            const resourceSection = getResourceInfoSection();

            expect(screen.getAllByText('Resource Information')).toHaveLength(1);
            const resourceInfoHeading = within(resourceSection).getByRole('heading', { level: 3, name: /Resource Information/i });
            expect(resourceInfoHeading).toHaveAttribute('id', 'resource-info-heading');
            expect(resourceInfoHeading.querySelector('div, p')).toBeNull();
            expect(resourceInfoHeading).not.toHaveTextContent('Basic metadata about your dataset including identifiers and type.');
            expect(resourceSection).toHaveAttribute('aria-labelledby', 'resource-info-heading');
            expect(within(resourceSection).getByText('Resource Information')).toBeInTheDocument();
            expect(within(resourceSection).getByText('Basic metadata about your dataset including identifiers and type.')).toBeInTheDocument();
            expect(within(resourceSection).getByLabelText('Required')).toBeInTheDocument();
            expect(within(resourceSection).getByLabelText('Section incomplete or has errors')).toBeInTheDocument();
            expect(within(resourceSection).getByLabelText('DOI')).toBeVisible();
            expect(resourceSection.querySelector('[data-slot="accordion-trigger"]')).toBeNull();
            expect(resourceSection).not.toHaveAttribute('aria-expanded');

            const helpButton = screen.getByRole('button', { name: /Help for Resource Information/i });
            expect(helpButton.closest('[data-slot="accordion-trigger"]')).toBeNull();
        });

        it('marks Resource Information complete without a language selection', async () => {
            await renderDataCiteForm({
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Dataset without language metadata', titleType: 'main-title' }],
                availableDatacenters,
                initialDatacenterId: 1,
            });

            const resourceSection = getResourceInfoSection();

            expect(within(resourceSection).getByLabelText('Section complete')).toBeInTheDocument();
            expect(within(resourceSection).queryByLabelText('Section incomplete or has errors')).not.toBeInTheDocument();
            expect(within(resourceSection).getByLabelText('Language of Data', { exact: false })).toHaveTextContent('Select language');
        });

        it('keeps counters and status indicators in accordion triggers without duplicate content headings', async () => {
            await renderDataCiteForm();

            const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
            const authorsTrigger = getAccordionTrigger(/Authors/i);
            const contributorsTrigger = getAccordionTrigger(/Contributors/i);

            expect(screen.getAllByText('Licenses and Rights')).toHaveLength(1);
            expect(within(licensesTrigger).getByText('Specify usage rights and restrictions for your dataset.')).toBeInTheDocument();
            expect(within(licensesTrigger).getByText('(1)')).toBeInTheDocument();
            expect(within(licensesTrigger).getByLabelText('Required')).toBeInTheDocument();
            expect(within(licensesTrigger).getByLabelText('Section incomplete or has errors')).toBeInTheDocument();

            expect(screen.getAllByText('Authors')).toHaveLength(1);
            expect(within(authorsTrigger).getByText('(0)')).toBeInTheDocument();
            expect(within(authorsTrigger).getByLabelText('Required')).toBeInTheDocument();

            expect(screen.getAllByText('Contributors')).toHaveLength(1);
            expect(within(contributorsTrigger).getByText('(0)')).toBeInTheDocument();
            expect(within(contributorsTrigger).getByLabelText('Optional section')).toBeInTheDocument();
        });

        it('keeps help actions outside accordion trigger buttons', async () => {
            await renderDataCiteForm();

            const resourceSection = getResourceInfoSection();
            const resourceHelp = screen.getByRole('button', { name: /Help for Resource Information/i });
            const licenseHelp = screen.getByRole('button', { name: /Help for Licenses and Rights/i });

            expect(resourceSection.querySelector('[data-slot="accordion-trigger"]')).toBeNull();
            expect(resourceHelp.closest('[data-slot="accordion-trigger"]')).toBeNull();
            expect(licenseHelp.closest('[data-slot="accordion-trigger"]')).toBeNull();
        });
    });

    describe('Accordion bulk controls', () => {
        it('renders collapse-all actions next to visible field group triggers and hides expand-all while all are open', async () => {
            await renderDataCiteForm();

            await waitFor(() => {
                expect(screen.getAllByTestId('collapse-all-field-groups').length).toBeGreaterThanOrEqual(12);
            });

            expect(screen.queryAllByTestId('expand-all-field-groups')).toHaveLength(0);

            const firstCollapseAllButton = screen.getAllByRole('button', { name: /Collapse all field groups/i })[0];
            expect(firstCollapseAllButton).not.toHaveAttribute('data-slot', 'accordion-trigger');
            expect(firstCollapseAllButton.closest('[data-slot="accordion-trigger"]')).toBeNull();
        });

        it('ignores a legacy saved resource-info preference while keeping the static section visible', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: ['resource-info'],
                curationAccordionRevision: null,
            });

            await renderDataCiteForm();

            expect(getResourceInfoSection()).toBeVisible();
            expect(within(getResourceInfoSection()).getByLabelText('DOI')).toBeVisible();
            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');
            expect(screen.getAllByRole('button', { name: /Expand all field groups/i }).length).toBeGreaterThan(0);
            expect(axios.put).not.toHaveBeenCalled();
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('collapses every visible field group and persists an empty open item list', async () => {
            await renderDataCiteForm();
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await user.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);

            expect(getResourceInfoSection()).toBeVisible();
            expect(within(getResourceInfoSection()).getByLabelText('DOI')).toBeVisible();
            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');
            expect(getAccordionTrigger(/Funding References/i)).toHaveAttribute('aria-expanded', 'false');
            expect(screen.queryAllByTestId('collapse-all-field-groups')).toHaveLength(0);
            expect(screen.getAllByTestId('expand-all-field-groups').length).toBeGreaterThanOrEqual(12);
            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledWith('/settings/curation-accordion', {
                    open_items: [],
                    revision: expect.any(Number),
                });
            });
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('preserves hidden conditional field groups when collapsing all visible field groups', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: ['resource-info', 'authors', 'funding-references', 'used-instruments'],
                curationAccordionRevision: null,
            });
            global.fetch = vi.fn((input: RequestInfo | URL) => {
                const url = input.toString();

                if (url.includes('/api/v1/vocabularies/pid-availability')) {
                    return Promise.resolve(createJsonResponse({ pid4inst: { available: false } }));
                }

                return createDefaultFetchResponse(url);
            });

            await renderDataCiteForm();

            fireEvent.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);

            expect(getResourceInfoSection()).toBeVisible();
            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');
            expect(getAccordionTrigger(/Funding References/i)).toHaveAttribute('aria-expanded', 'false');
            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledWith('/settings/curation-accordion', {
                    open_items: ['used-instruments'],
                    revision: expect.any(Number),
                });
            });
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('expands every visible field group from a saved collapsed preference', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: [],
                curationAccordionRevision: null,
            });
            await renderDataCiteForm();
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            expect(getResourceInfoSection()).toBeVisible();
            expect(within(getResourceInfoSection()).getByLabelText('DOI')).toBeVisible();

            await user.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);

            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'true');
            expect(getAccordionTrigger(/Funding References/i)).toHaveAttribute('aria-expanded', 'true');
            expect(screen.queryAllByTestId('expand-all-field-groups')).toHaveLength(0);
            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledWith(
                    '/settings/curation-accordion',
                    expect.objectContaining({
                        open_items: expect.arrayContaining(['authors', 'funding-references']),
                        revision: expect.any(Number),
                    }),
                );
            });
            const payload = vi.mocked(axios.put).mock.calls[0][1] as CurationAccordionPreferencePayload;
            expect(payload.open_items).not.toContain('resource-info');
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('preserves hidden conditional field groups when expanding all visible field groups', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: ['used-instruments'],
                curationAccordionRevision: null,
            });
            global.fetch = vi.fn((input: RequestInfo | URL) => {
                const url = input.toString();

                if (url.includes('/api/v1/vocabularies/pid-availability')) {
                    return Promise.resolve(createJsonResponse({ pid4inst: { available: false } }));
                }

                return createDefaultFetchResponse(url);
            });

            await renderDataCiteForm();

            fireEvent.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);

            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'true');
            expect(getAccordionTrigger(/Funding References/i)).toHaveAttribute('aria-expanded', 'true');
            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledTimes(1);
            });
            const payload = vi.mocked(axios.put).mock.calls[0][1] as CurationAccordionPreferencePayload;
            expect(payload.open_items).toEqual(expect.arrayContaining(['authors', 'funding-references', 'used-instruments']));
            expect(payload.open_items).not.toContain('resource-info');
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('does not include hidden conditional field groups when expanding all', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: [],
                curationAccordionRevision: null,
            });
            global.fetch = vi.fn((input: RequestInfo | URL) => {
                const url = input.toString();

                if (url.includes('/api/v1/vocabularies/pid-availability')) {
                    return Promise.resolve(createJsonResponse({ pid4inst: { available: false } }));
                }

                return createDefaultFetchResponse(url);
            });

            await renderDataCiteForm();
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await user.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);

            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledTimes(1);
            });
            const payload = vi.mocked(axios.put).mock.calls[0][1] as CurationAccordionPreferencePayload;
            expect(payload.open_items).not.toContain('msl-laboratories');
            expect(payload.open_items).not.toContain('used-instruments');
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('preserves hidden conditional field groups when toggling a visible field group', async () => {
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: ['authors', 'used-instruments'],
                curationAccordionRevision: null,
            });
            global.fetch = vi.fn((input: RequestInfo | URL) => {
                const url = input.toString();

                if (url.includes('/api/v1/vocabularies/pid-availability')) {
                    return Promise.resolve(createJsonResponse({ pid4inst: { available: false } }));
                }

                return createDefaultFetchResponse(url);
            });

            await renderDataCiteForm();
            vi.useFakeTimers();

            try {
                fireEvent.click(getAccordionTrigger(/Authors/i));
                await advanceAccordionPreferenceDebounce();
            } finally {
                vi.useRealTimers();
            }

            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');
            expect(getResourceInfoSection()).toBeVisible();
            const payload = vi.mocked(axios.put).mock.calls[0][1] as CurationAccordionPreferencePayload;
            expect(payload.open_items).toContain('used-instruments');
            expect(payload.open_items).not.toContain('authors');
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('debounces rapid individual toggles and persists only the latest complete state', async () => {
            await renderDataCiteForm();
            vi.useFakeTimers();

            try {
                fireEvent.click(getAccordionTrigger(/Authors/i));
                fireEvent.click(getAccordionTrigger(/Contributors/i));

                expect(axios.put).not.toHaveBeenCalled();
                await advanceAccordionPreferenceDebounce();

                expect(axios.put).toHaveBeenCalledTimes(1);
                const payload = vi.mocked(axios.put).mock.calls[0][1] as CurationAccordionPreferencePayload;
                expect(payload.open_items).not.toContain('authors');
                expect(payload.open_items).not.toContain('contributors');
                expect(payload.open_items).toContain('funding-references');
                expect(mockRouterPut).not.toHaveBeenCalled();
            } finally {
                vi.useRealTimers();
            }
        });

        it('seeds preference revisions from the latest server revision', async () => {
            const serverRevision = 4_000_000_000_000_000;
            mockUsePageProps.mockReturnValue({
                curationAccordionOpenItems: null,
                curationAccordionRevision: serverRevision,
            });
            await renderDataCiteForm();

            fireEvent.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);

            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledTimes(1);
            });
            const payload = vi.mocked(axios.put).mock.calls[0][1] as CurationAccordionPreferencePayload;
            expect(payload.revision).toBe(serverRevision + 1);
        });

        it('resynchronizes future preference revisions returned by the server', async () => {
            const serverRevision = 4_000_000_000_000_000;
            vi.mocked(axios.put).mockResolvedValueOnce({
                data: undefined,
                status: 204,
                statusText: 'No Content',
                headers: { 'x-curation-accordion-revision': String(serverRevision) },
                config: {},
            } as Awaited<ReturnType<typeof axios.put>>);
            await renderDataCiteForm();

            fireEvent.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);
            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledTimes(1);
            });
            await act(async () => {
                await Promise.resolve();
            });

            fireEvent.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);
            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledTimes(2);
            });
            const payload = vi.mocked(axios.put).mock.calls[1][1] as CurationAccordionPreferencePayload;
            expect(payload.revision).toBe(serverRevision + 1);
        });

        it('serializes immediate preference writes so the newest state is persisted last', async () => {
            const firstRequest = createDeferred<unknown>();
            vi.mocked(axios.put).mockReturnValueOnce(firstRequest.promise as ReturnType<typeof axios.put>);
            await renderDataCiteForm();

            fireEvent.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);
            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledTimes(1);
            });

            fireEvent.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);
            expect(axios.put).toHaveBeenCalledTimes(1);

            firstRequest.resolve({});

            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledTimes(2);
            });
            const firstPayload = vi.mocked(axios.put).mock.calls[0][1] as CurationAccordionPreferencePayload;
            const secondPayload = vi.mocked(axios.put).mock.calls[1][1] as CurationAccordionPreferencePayload;
            expect(firstPayload.open_items).not.toContain('authors');
            expect(firstPayload.open_items).not.toContain('funding-references');
            expect(secondPayload.open_items).toEqual(expect.arrayContaining(['authors', 'funding-references']));
            expect(secondPayload.revision).toBeGreaterThan(firstPayload.revision);
            expect(mockRouterPut).not.toHaveBeenCalled();
        });

        it('keeps the local accordion state and reports background persistence failures', async () => {
            const feedbackErrorSpy = vi.spyOn(feedback, 'error');
            vi.mocked(axios.put).mockRejectedValueOnce(new Error('Network error'));
            await renderDataCiteForm();

            fireEvent.click(screen.getAllByRole('button', { name: /Collapse all field groups/i })[0]);

            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');
            await waitFor(() => {
                expect(feedbackErrorSpy).toHaveBeenCalledWith('Failed to save the form group display preference.');
            });
            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'false');

            fireEvent.click(screen.getAllByRole('button', { name: /Expand all field groups/i })[0]);
            await waitFor(() => {
                expect(axios.put).toHaveBeenCalledTimes(2);
            });
            expect(getAccordionTrigger(/Authors/i)).toHaveAttribute('aria-expanded', 'true');
            expect(mockRouterPut).not.toHaveBeenCalled();
            feedbackErrorSpy.mockRestore();
        });
    });

    it('renders fields, title options and supports adding/removing titles', { timeout: 60000 }, async () => {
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
            />,
        );
        expect(useRorAffiliations).toHaveBeenCalled();
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        // form sections
        const resourceSection = getResourceInfoSection();
        // Use getAllByRole and filter for Authors/Contributors to avoid matching Import CSV buttons
        const authorsButtons = screen.getAllByRole('button', { name: /Authors/i });
        const authorsTrigger = authorsButtons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
        if (!authorsTrigger) throw new Error('Authors accordion trigger not found');

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);

        const contributorsButtons = screen.getAllByRole('button', { name: /Contributors/i });
        const contributorsTrigger = contributorsButtons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
        if (!contributorsTrigger) throw new Error('Contributors accordion trigger not found');

        expect(resourceSection).toBeVisible();
        expect(resourceSection.querySelector('[data-slot="accordion-trigger"]')).toBeNull();
        expect(authorsTrigger).toHaveAttribute('aria-expanded', 'true');
        expect(licensesTrigger).toHaveAttribute('aria-expanded', 'true');
        expect(contributorsTrigger).toHaveAttribute('aria-expanded', 'true');
        expect(authorsTrigger).toBeInTheDocument();

        // basic fields
        expect(screen.getByLabelText('DOI')).toBeInTheDocument();
        expect(screen.getByLabelText('Year', { exact: false })).toBeInTheDocument();
        expect(screen.getByLabelText('Version')).toBeInTheDocument();

        // resource type option
        const resourceTypeTrigger = screen.getByLabelText('Resource Type', { exact: false });
        await user.click(resourceTypeTrigger);
        expect(await screen.findByRole('option', { name: 'Dataset' })).toBeInTheDocument();

        // language options
        const languageTrigger = screen.getByLabelText('Language of Data', {
            exact: false,
        });
        expect(languageTrigger).not.toHaveAttribute('aria-required');
        expect(languageTrigger).toHaveTextContent('Select language');
        const languageLabel = screen.getByText(/Language of Data/, { selector: 'label' });
        expect(languageLabel).not.toHaveTextContent('*');
        await user.click(languageTrigger);
        for (const option of languages) {
            expect(await screen.findByRole('option', { name: option.name })).toBeInTheDocument();
        }
        await user.keyboard('{Escape}');

        // license field
        let licenseTriggers = screen.getAllByLabelText(/^License/, {
            selector: 'button',
        });
        const licenseTrigger = licenseTriggers[0];
        expect(licenseTrigger).toHaveAttribute('aria-required', 'true');
        const licenseLabel = screen.getAllByText('License', { selector: 'label' })[0];
        expect(licenseLabel).toHaveTextContent('*');
        expect(screen.queryByRole('button', { name: 'Add license' })).not.toBeInTheDocument();
        await user.click(licenseTrigger);
        const mitOption = await screen.findByRole('option', {
            name: 'MIT License',
        });
        await user.click(mitOption);
        const addLicenseButton = screen.getByRole('button', { name: 'Add license' });
        await user.click(addLicenseButton);
        licenseTriggers = screen.getAllByLabelText(/^License/, {
            selector: 'button',
        });
        expect(licenseTriggers).toHaveLength(2);
        expect(licenseTriggers[1]).not.toHaveAttribute('aria-required', 'true');
        expect(screen.getByRole('button', { name: 'Remove license' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Add license' })).not.toBeInTheDocument();

        // title fields
        const titleInput = screen.getByRole('textbox', { name: /Title/ });
        expect(titleInput).toBeInTheDocument();
        const titleTypeTrigger = screen.getByRole('combobox', { name: /Title Type/ });
        expect(titleTypeTrigger).toHaveTextContent('Main Title');

        await ensureAuthorsOpen(user);

        // Add first author
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        await ensureContributorsOpen(user);

        // Add first contributor
        const addFirstContributorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Cc]ontributor/i });
        await user.click(addFirstContributorButton);

        // author fields
        expect(await screen.findByText('Author type')).toBeInTheDocument();
        // After adding both author and contributor, expect 2 ORCID fields
        expect(await screen.findAllByLabelText('ORCID')).toHaveLength(2);
        expect(screen.getAllByText('Affiliations', { selector: 'label' })).toHaveLength(2);
        // Multiple "Add author" buttons exist (desktop + mobile), use getAllByRole
        expect(screen.getAllByRole('button', { name: /Add.*author/i }).length).toBeGreaterThan(0);

        expect(await screen.findByText('Contributor type')).toBeInTheDocument();
        expect(screen.getByLabelText(/^Roles/)).toBeInTheDocument();
        // After adding first contributor, button text changes - use more flexible pattern
        expect(screen.getAllByRole('button', { name: /Add.*contributor/i }).length).toBeGreaterThan(0);

        // add and remove title rows
        const addButton = screen.getByRole('button', { name: 'Add title' });
        expect(addButton).toBeDisabled();
        await user.type(titleInput, 'First Title');
        expect(addButton).toBeEnabled();
        await user.click(addButton);
        const titleInputs = screen.getAllByRole('textbox', { name: /Title/ });
        expect(titleInputs).toHaveLength(2);
        expect(addButton).toBeDisabled();
        const secondTitleTypeTrigger = screen.getAllByRole('combobox', {
            name: /Title Type/,
        })[1];
        expect(secondTitleTypeTrigger).toHaveTextContent('Subtitle');
        await user.click(secondTitleTypeTrigger);
        expect(screen.queryByRole('option', { name: 'Main Title' })).not.toBeInTheDocument();
        await user.click(secondTitleTypeTrigger);
        const removeButton = screen.getByRole('button', { name: 'Remove title' });
        await user.click(removeButton);
        expect(screen.getAllByRole('textbox', { name: /Title/ })).toHaveLength(1);
    });

    it('uses complete responsive resource information rows and keeps long selected datacenter badges wrapped', async () => {
        const longDatacenterName = 'DEKORP - German Continental Seismic Reflection Program';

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
                availableDatacenters={[{ id: 1, name: longDatacenterName }]}
                initialDatacenterId={1}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(screen.getByTestId('resource-information-fields-grid')).toHaveClass('grid', 'gap-4', 'md:grid-cols-12', '2xl:grid-cols-14');

        const fieldSpans = [
            { field: screen.getByLabelText('DOI').parentElement, medium: 4, wide: 3 },
            { field: screen.getByLabelText('Year', { exact: false }).parentElement, medium: 2, wide: 1 },
            { field: screen.getByTestId('resource-type-select').parentElement, medium: 3, wide: 2 },
            { field: screen.getByTestId('access-level-select').parentElement, medium: 3, wide: 2 },
            { field: screen.getByTestId('datacenter-select').parentElement, medium: 6, wide: 3 },
            { field: screen.getByLabelText('Version').parentElement, medium: 2, wide: 1 },
            { field: screen.getByTestId('language-select').parentElement, medium: 4, wide: 2 },
        ];

        for (const { field, medium, wide } of fieldSpans) {
            expect(field).toHaveClass(`md:col-span-${medium}`, `2xl:col-span-${wide}`);
        }

        expect(fieldSpans.slice(0, 4).reduce((sum, { medium }) => sum + medium, 0)).toBe(12);
        expect(fieldSpans.slice(4).reduce((sum, { medium }) => sum + medium, 0)).toBe(12);
        expect(fieldSpans.reduce((sum, { wide }) => sum + wide, 0)).toBe(14);

        const resourceTypeField = screen.getByTestId('resource-type-select').parentElement;
        const accessLevelField = screen.getByTestId('access-level-select').parentElement;
        const datacenterField = screen.getByTestId('datacenter-select').parentElement;
        const versionField = screen.getByLabelText('Version').parentElement;
        const languageField = screen.getByTestId('language-select').parentElement;
        expect(resourceTypeField).toHaveClass('min-w-0');
        expect(accessLevelField).toHaveClass('min-w-0');
        expect(datacenterField).toHaveClass('min-w-0');
        expect(versionField).toHaveClass('min-w-0');
        expect(languageField).toHaveClass('min-w-0');

        const selectedDatacenter = screen.getByText(longDatacenterName);
        expect(selectedDatacenter).toHaveClass('whitespace-normal');
        expect(selectedDatacenter).toHaveClass('wrap-break-word');
    });

    it('announces available author roles for accessible guidance', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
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
            />,
        );

        await ensureAuthorsOpen(user);

        const message = await screen.findByTestId('author-roles-availability');
        expect(message).toHaveTextContent('The available author role is Author.');
        expect(message).toHaveAttribute('id', 'author-roles-description');

        // Add first author to make the author-entries-group visible
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const group = await screen.findByTestId('author-entries-group');
        expect(group).toHaveAttribute('role', 'list');
        expect(group).toHaveAttribute('aria-describedby', 'author-roles-description');
    });

    it('lets curators add and remove contributors without losing existing entries', async () => {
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
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureContributorsOpen(user);

        // Add first contributor
        const addFirstContributorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Cc]ontributor/i });
        await user.click(addFirstContributorButton);

        expect(await screen.findByRole('heading', { name: 'Contributor 1' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Contributor 2' })).not.toBeInTheDocument();

        // After adding first contributor, button text changes - use more flexible pattern
        const addContributorButton = await screen.findByRole('button', { name: /Add.*contributor/i });
        await user.click(addContributorButton);

        expect(await screen.findByRole('heading', { name: 'Contributor 2' })).toBeInTheDocument();

        const removeContributorButton = screen.getByRole('button', {
            name: 'Remove contributor 2',
        });
        await user.click(removeContributorButton);

        await waitFor(() => {
            expect(screen.queryByRole('heading', { name: 'Contributor 2' })).not.toBeInTheDocument();
        });

        await user.click(screen.getByRole('button', { name: 'Remove contributor 1' }));

        expect(screen.queryByRole('heading', { name: 'Contributor 1' })).not.toBeInTheDocument();
        const emptyState = screen.getByTestId('contributors-empty-state');
        expect(within(emptyState).getByText('No contributors yet')).toBeInTheDocument();
        expect(within(emptyState).getByRole('button', { name: 'Import contributors from CSV file' })).toBeEnabled();
        const trigger = getAccordionTrigger(/Contributors/i);
        expect(within(trigger).getByText('(0)')).toBeInTheDocument();
        expect(within(trigger).getByLabelText('Optional section')).toBeInTheDocument();

        await user.click(within(emptyState).getByRole('button', { name: 'Add first contributor' }));

        expect(screen.getByRole('heading', { name: 'Contributor 1' })).toBeInTheDocument();
        expect(screen.queryByTestId('contributors-empty-state')).not.toBeInTheDocument();
        expect(within(trigger).getByText('(1)')).toBeInTheDocument();
    });

    it.each([
        ['person', 'draft'],
        ['person', 'validate'],
        ['institution', 'draft'],
        ['institution', 'validate'],
    ] as const)('saves an empty contributor list after removing the last %s via %s', { timeout: 30000 }, async (type, saveMode) => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const props: Partial<DataCiteFormProps> = {
            initialResourceId: '42',
            initialYear: '2025',
            initialResourceType: '1',
            initialTitles: [{ title: 'Contributor removal', titleType: 'main-title' }],
            initialLicenses: ['MIT'],
            initialAuthors: [{ type: 'person', firstName: 'Jane', lastName: 'Doe', isContact: true, email: 'jane@example.org' }],
            initialDescriptions: [{ type: 'Abstract', description: 'A complete abstract describing this dataset for validation.' }],
            initialContributors:
                type === 'person'
                    ? [{ type: 'person', firstName: 'Ada', lastName: 'Lovelace', roles: ['Researcher'] }]
                    : [{ type: 'institution', institutionName: 'Example Institute', roles: ['HostingInstitution'] }],
            availableDatacenters,
            initialDatacenterId: 1,
        };
        const view = await renderDataCiteForm(props);
        await ensureContributorsOpen(user);
        await user.click(screen.getByRole('button', { name: 'Remove contributor 1' }));

        await user.click(saveMode === 'draft' ? screen.getByTestId('save-draft-button') : screen.getByRole('button', { name: /^validate$/i }));

        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        const endpoint = saveMode === 'draft' ? '/editor/resources/draft' : '/editor/resources';
        await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledWith(endpoint, expect.any(Object), expect.any(Object)));
        const payload = mockedAxios.post.mock.calls.find(([url]) => url === endpoint)![1];
        expect(payload).toMatchObject({ resourceId: 42, contributors: [] });
        expect(payload.authors).toEqual([
            expect.objectContaining({ type: 'person', firstName: 'Jane', lastName: 'Doe', isContact: true, email: 'jane@example.org' }),
        ]);

        view.unmount();
        await renderDataCiteForm({ ...props, initialContributors: payload.contributors });
        await ensureContributorsOpen(user);
        expect(screen.getByTestId('contributors-empty-state')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Remove contributor/ })).not.toBeInTheDocument();
    });

    describe('Make Author (Issue #1541)', () => {
        const orcid = '0000-0002-1825-0097';
        const ada = { type: 'person' as const, firstName: 'Ada', lastName: 'Lovelace', orcid, orcidVerified: true };
        const title = { title: 'Promotion test dataset', titleType: 'main-title' };

        it.each(['No', 'Close', 'Escape'] as const)('leaves both lists alone on %s and restores focus', async (dismissal) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [title],
                initialAuthors: [{ type: 'person', firstName: 'Jane', lastName: 'Doe' }],
                initialContributors: [{ ...ada, roles: ['Data Collector'] }],
            });
            await ensureContributorsOpen(user);
            await ensureAuthorsOpen(user);

            const button = screen.getByRole('button', { name: 'Make Author' });
            await user.click(button);
            const dialog = screen.getByRole('dialog', { name: 'Make Author' });
            expect(dialog).toHaveTextContent('Do you want to make Ada Lovelace an author?');
            expect(within(dialog).getByRole('listitem')).toHaveTextContent('Data Collector');

            if (dismissal === 'Escape') {
                await user.keyboard('{Escape}');
            } else {
                await user.click(within(dialog).getByRole('button', { name: dismissal }));
            }

            await waitFor(() => expect(button).toHaveFocus());
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(within(screen.getByRole('region', { name: 'Author 1' })).getByRole('textbox', { name: /Last name/i })).toHaveValue('Doe');
            expect(screen.queryByRole('heading', { name: 'Author 2' })).not.toBeInTheDocument();
            expect(within(screen.getByRole('region', { name: 'Contributor 1' })).getByRole('textbox', { name: /Last name/i })).toHaveValue(
                'Lovelace',
            );
            expect(axios.post).not.toHaveBeenCalled();
        });

        it('adds a separate contact author with the same ORCID and submits both lists on Save Draft', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [title],
                initialAuthors: [{ ...ada, resourceCreatorId: 7 }],
                initialContributors: [
                    { type: 'institution', institutionName: 'Retained institute', roles: ['Hosting Institution'] },
                    {
                        ...ada,
                        roles: ['ContactPerson', 'DataCollector', 'Legacy Reviewer'],
                        email: 'ada@example.org',
                        website: 'https://example.org/ada',
                        affiliations: [{ value: 'Analytical Lab', rorId: 'https://ror.org/04z8jg394' }],
                    },
                ],
            });
            await ensureContributorsOpen(user);
            const selected = screen.getByRole('region', { name: 'Contributor 2' });
            await user.click(within(selected).getByRole('button', { name: 'Make Author' }));

            const dialog = screen.getByRole('dialog', { name: 'Make Author' });
            expect(
                within(dialog)
                    .getAllByRole('listitem')
                    .map((item) => item.textContent),
            ).toEqual(['Data Collector', 'Legacy Reviewer']);
            expect(dialog).toHaveTextContent('The Contact Person role, email address and website will be carried over');
            await user.click(within(dialog).getByRole('button', { name: 'Yes' }));

            const authorHeading = await screen.findByRole('heading', { name: 'Author 2' });
            await waitFor(() => expect(authorHeading).toHaveFocus());
            const existing = screen.getByRole('region', { name: 'Author 1' });
            const promoted = screen.getByRole('region', { name: 'Author 2' });
            expect(within(existing).getByRole('checkbox', { name: /Contact Person/i })).not.toBeChecked();
            expect(within(promoted).getByRole('checkbox', { name: /Contact Person/i })).toBeChecked();
            expect(within(promoted).getByRole('textbox', { name: 'Email address' })).toHaveValue('ada@example.org');
            expect(within(promoted).getByRole('textbox', { name: 'Website' })).toHaveValue('https://example.org/ada');
            expect(within(screen.getByRole('region', { name: 'Contributor 1' })).getByRole('textbox', { name: /Institution name/i })).toHaveValue(
                'Retained institute',
            );
            expect(screen.queryByRole('heading', { name: 'Contributor 2' })).not.toBeInTheDocument();
            expect(axios.post).not.toHaveBeenCalled();

            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() =>
                expect(axios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({
                        authors: [
                            expect.objectContaining({ position: 0, orcid, resourceCreatorId: 7, isContact: false }),
                            expect.objectContaining({
                                position: 1,
                                keepSeparateInEditor: true,
                                orcid,
                                isContact: true,
                                email: 'ada@example.org',
                                website: 'https://example.org/ada',
                                affiliations: [{ value: 'Analytical Lab', rorId: 'https://ror.org/04z8jg394' }],
                            }),
                        ],
                        contributors: [expect.objectContaining({ position: 0, roles: ['Hosting Institution'] })],
                    }),
                    expect.any(Object),
                ),
            );
        });

        it.each([undefined, 'https://ror.org/04z8jg394'])(
            'autosaves an institution with own identifier %s separately from its affiliation',
            async (identifier) => {
                vi.useFakeTimers();
                const affiliation = { value: 'Other Institute', rorId: 'https://ror.org/04wxnsj81' };
                const view = await renderDataCiteForm({
                    initialResourceId: '42',
                    initialTitles: [title],
                    initialContributors: [
                        {
                            type: 'institution',
                            institutionName: 'Analytical Society',
                            identifier,
                            identifierType: 'ROR',
                            affiliations: [affiliation],
                        },
                    ],
                });
                try {
                    const trigger = getAccordionTrigger(/Contributors/i);
                    if (trigger.getAttribute('aria-expanded') === 'false') fireEvent.click(trigger);
                    fireEvent.click(screen.getByRole('button', { name: 'Make Author' }));
                    const dialog = screen.getByRole('dialog', { name: 'Make Author' });
                    expect(dialog).toHaveTextContent('Analytical Society');
                    expect(within(dialog).queryByRole('list')).not.toBeInTheDocument();
                    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes' }));

                    expect(screen.getByRole('heading', { name: 'Author 1' })).toBeInTheDocument();
                    expect(screen.getByTestId('contributors-empty-state')).toBeInTheDocument();
                    expect(axios.post).not.toHaveBeenCalled();
                    await act(async () => vi.advanceTimersByTimeAsync(60_000));
                    expect(axios.post).toHaveBeenCalledWith(
                        '/editor/resources/draft',
                        expect.objectContaining({
                            authors: [
                                expect.objectContaining({
                                    type: 'institution',
                                    institutionName: 'Analytical Society',
                                    ...(identifier ? { identifier, identifierType: 'ROR' } : {}),
                                    rorId: null,
                                    affiliations: [affiliation],
                                    keepSeparateInEditor: true,
                                }),
                            ],
                            contributors: [],
                            intent: 'autosave',
                        }),
                        expect.any(Object),
                    );
                } finally {
                    view.unmount();
                    vi.useRealTimers();
                }
            },
        );

        it('requires an author name before moving an incomplete card', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({ initialContributors: [{ type: 'person', firstName: 'Ada', roles: ['Other'] }] });
            await ensureContributorsOpen(user);
            const button = screen.getByRole('button', { name: 'Make Author' });
            expect(button).toBeDisabled();
            expect(button).toHaveAccessibleDescription('Enter a last name to make this contributor an author.');
            await user.type(within(screen.getByRole('region', { name: 'Contributor 1' })).getByRole('textbox', { name: /Last name/i }), 'Lovelace');
            expect(button).toBeEnabled();
        });
    });

    it('save button is always enabled regardless of required fields (Issue #538)', { timeout: 60000 }, async () => {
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
            />,
        );

        const saveButton = screen.getByRole('button', { name: 'Validate' });

        // Save button should always be enabled, even when required fields are empty
        expect(saveButton).toBeEnabled();
        expect(saveButton).toHaveAttribute('aria-disabled', 'false');
    });

    it('shows the used instruments section when PID4INST is enabled', async () => {
        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        await waitFor(() => {
            expect(fetch).toHaveBeenCalledWith('/api/v1/vocabularies/pid-availability');
        });

        expect(await screen.findByText('Add Instrument')).toBeInTheDocument();
        expect(screen.getByTestId('used-instruments-section')).toBeInTheDocument();
    });

    it('does not render the used instruments section while PID4INST availability is still loading', async () => {
        const pidAvailabilityRequest = createDeferred<Response>();

        vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
            const url = input.toString();

            if (url.includes('/api/v1/vocabularies/pid-availability')) {
                return pidAvailabilityRequest.promise;
            }

            return createDefaultFetchResponse(url);
        });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        await waitFor(() => {
            expect(fetch).toHaveBeenCalledWith('/api/v1/vocabularies/pid-availability');
        });

        expect(screen.queryByTestId('used-instruments-section')).not.toBeInTheDocument();
        expect(screen.queryByText('Add Instrument')).not.toBeInTheDocument();

        pidAvailabilityRequest.resolve(
            createJsonResponse({
                pid4inst: { available: true },
                ror: { available: true },
            }),
        );

        expect(await screen.findByText('Add Instrument')).toBeInTheDocument();
        expect(screen.getByTestId('used-instruments-section')).toBeInTheDocument();
    });

    it('hides the used instruments section when PID4INST is disabled', async () => {
        vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
            const url = input.toString();

            if (url.includes('/api/v1/vocabularies/pid-availability')) {
                return Promise.resolve(
                    createJsonResponse({
                        pid4inst: { available: false },
                        ror: { available: true },
                    }),
                );
            }

            return createDefaultFetchResponse(url);
        });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        await waitFor(() => {
            expect(fetch).toHaveBeenCalledWith('/api/v1/vocabularies/pid-availability');
        });

        await waitFor(() => {
            expect(screen.queryByTestId('used-instruments-section')).not.toBeInTheDocument();
        });

        expect(screen.queryByText('Unable to load instrument data')).not.toBeInTheDocument();
    });

    it('keeps the used instruments section visible when the PID availability check returns non-OK', async () => {
        vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
            const url = input.toString();

            if (url.includes('/api/v1/vocabularies/pid-availability')) {
                return Promise.resolve(createJsonResponse({}, { status: 500 }));
            }

            return createDefaultFetchResponse(url);
        });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(await screen.findByTestId('used-instruments-section')).toBeInTheDocument();
        expect(await screen.findByText('Add Instrument')).toBeInTheDocument();
    });

    it('keeps the used instruments section visible when the PID availability check throws', async () => {
        using diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {});

        vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
            const url = input.toString();

            if (url.includes('/api/v1/vocabularies/pid-availability')) {
                return Promise.reject(new Error('network down'));
            }

            return createDefaultFetchResponse(url);
        });

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(await screen.findByTestId('used-instruments-section')).toBeInTheDocument();
        expect(await screen.findByText('Add Instrument')).toBeInTheDocument();

        expect(diagnostic).toHaveBeenCalledExactlyOnceWith(
            'Failed to check PID availability, keeping PID-dependent fields visible',
            expect.objectContaining({ message: 'network down' }),
        );
    });

    it('does not warn about PID availability after the form unmounts', async () => {
        const pidAvailabilityRequest = createDeferred<Response>();
        const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

        vi.mocked(fetch).mockImplementation((input: RequestInfo | URL) => {
            const url = input.toString();

            if (url.includes('/api/v1/vocabularies/pid-availability')) {
                return pidAvailabilityRequest.promise;
            }

            return createDefaultFetchResponse(url);
        });

        const { unmount } = await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                descriptionTypes={descriptionTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                googleMapsApiKey="test-api-key"
            />,
        );

        await waitFor(() => {
            expect(fetch).toHaveBeenCalledWith('/api/v1/vocabularies/pid-availability');
        });

        unmount();

        await act(async () => {
            pidAvailabilityRequest.reject(new Error('network down'));
            await Promise.resolve();
        });

        expect(consoleWarnSpy).not.toHaveBeenCalled();
    });

    it('shows validation error list when saving with missing required fields (Issue #538)', { timeout: 60000 }, async () => {
        const { container } = await render(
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
            />,
        );

        // Submit the form without filling any required fields
        const formElement = container.querySelector('form')!;
        await act(async () => {
            fireEvent.submit(formElement);
        });

        // ValidationAlert should show with the error summary
        await waitFor(() => {
            expect(screen.getByText('Please complete all required fields before saving.')).toBeInTheDocument();
        });

        // Individual missing field messages should be listed
        expect(screen.getByRole('button', { name: /^Main Title is required\.$/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Publication Year is required\.$/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Resource Type is required\.$/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^At least one License is required\.$/i })).toBeInTheDocument();
    });

    it('shows validation error list on every save attempt, not just the first (Issue #538)', { timeout: 60000 }, async () => {
        const { container } = await render(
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
            />,
        );

        const formElement = container.querySelector('form')!;

        // First save attempt
        await act(async () => {
            fireEvent.submit(formElement);
        });
        await waitFor(() => {
            expect(screen.getByText('Please complete all required fields before saving.')).toBeInTheDocument();
        });
        expect(screen.getByRole('button', { name: /^Main Title is required\.$/i })).toBeInTheDocument();

        // Second save attempt — error list must still appear
        await act(async () => {
            fireEvent.submit(formElement);
        });
        await waitFor(() => {
            expect(screen.getByText('Please complete all required fields before saving.')).toBeInTheDocument();
        });
        expect(screen.getByRole('button', { name: /^Main Title is required\.$/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Publication Year is required\.$/i })).toBeInTheDocument();
    });

    it('supports managing person and institution authors with affiliations', { timeout: 60000 }, async () => {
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
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });

        await ensureAuthorsOpen(user);

        // Add the first author before accessing author scope
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const authorScope = await getAuthorScope();
        const typeTrigger = authorScope.getByRole('combobox', { name: /Author type/i });
        await user.click(typeTrigger);
        await user.click(await screen.findByRole('option', { name: 'Institution' }));

        expect(authorScope.getByRole('textbox', { name: /Institution name/i })).toBeInTheDocument();
        expect(authorScope.queryByRole('textbox', { name: /First name/i })).not.toBeInTheDocument();

        // Wait a bit for the select to be ready for next interaction
        await waitFor(() => expect(typeTrigger).toBeEnabled());
        await user.click(typeTrigger);
        await user.click(await screen.findByRole('option', { name: 'Person' }));

        expect(authorScope.getByRole('textbox', { name: /First name/i })).toBeInTheDocument();

        const affiliationField = authorScope.getByTestId('author-0-affiliations-field');
        expect(screen.queryByRole('button', { name: /Add affiliation/i })).not.toBeInTheDocument();
        expect(screen.queryByText('Separate multiple affiliations with commas.')).not.toBeInTheDocument();

        const affiliationInput = screen.getByTestId('author-0-affiliations-input') as TagifyEnabledInput;

        await waitFor(() => {
            expect(affiliationInput.tagify).toBeTruthy();
        });

        const affiliationTagify = getTagifyInstance(affiliationInput);

        await act(async () => {
            affiliationTagify.addTags(['University A', 'University B'], true, false);
        });

        await waitFor(() => {
            expect(affiliationField.querySelectorAll('.tagify__tag')).toHaveLength(2);
        });
        const affiliationValues = affiliationTagify.value.map((tag) => tag.value);
        expect(affiliationValues).toContain('University A');
        expect(affiliationValues).toContain('University B');

        const addAuthorButtons = await screen.findAllByRole('button', { name: /Add.*author/i });
        await user.click(addAuthorButtons[0]);
        expect(screen.getAllByRole('heading', { name: /Author \d/ })).toHaveLength(2);

        // After adding a second author, only the second author should have the Add button visible on desktop
        const updatedAddButtons = await screen.findAllByRole('button', { name: /Add.*author/i });
        expect(updatedAddButtons.length).toBeGreaterThanOrEqual(1);

        const removeAuthorButton = screen.getByRole('button', { name: 'Remove author 2' });
        await user.click(removeAuthorButton);
        expect(screen.getAllByRole('heading', { name: /Author \d/ })).toHaveLength(1);

        // After removing the second author, the Add button should be visible again
        expect((await screen.findAllByRole('button', { name: /Add.*author/i })).length).toBeGreaterThanOrEqual(1);
    });

    it('renders badges for affiliations that include recognised ROR IDs', async () => {
        const useRorAffiliationsMock = useRorAffiliations as unknown as Mock;
        useRorAffiliationsMock.mockReturnValue({
            suggestions: [
                {
                    value: 'Example University',
                    rorId: 'https://ror.org/05fjyn938',
                    searchTerms: [],
                },
            ],
            isLoading: false,
            error: null,
        });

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
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureAuthorsOpen(user);

        // Add the first author before accessing affiliation input
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const affiliationInput = screen.getByTestId('author-0-affiliations-input') as TagifyEnabledInput;

        await waitFor(() => {
            expect(affiliationInput.tagify).toBeTruthy();
        });

        const affiliationTagify = getTagifyInstance(affiliationInput);

        await act(async () => {
            affiliationTagify.addTags(
                [
                    {
                        value: 'Example University',
                        rorId: 'https://ror.org/05fjyn938',
                    },
                ],
                true,
                false,
            );
        });

        const badgesContainer = await screen.findByTestId('author-0-affiliations-ror-ids');
        expect(badgesContainer).toHaveTextContent('Linked ROR IDs');
        expect(badgesContainer).toHaveTextContent('https://ror.org/05fjyn938');
        const badgeElements = badgesContainer.querySelectorAll('[data-slot="badge"]');
        expect(badgeElements).toHaveLength(1);
    });

    it('does not display ROR badges when affiliations have no identifier', async () => {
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
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureAuthorsOpen(user);

        // Add the first author before accessing affiliation input
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const affiliationInput = screen.getByTestId('author-0-affiliations-input') as TagifyEnabledInput;

        await waitFor(() => {
            expect(affiliationInput.tagify).toBeTruthy();
        });

        const affiliationTagify = getTagifyInstance(affiliationInput);

        await act(async () => {
            affiliationTagify.addTags(['Independent Organisation'], true, false);
        });

        await waitFor(() => {
            expect(screen.queryByTestId('author-0-affiliations-ror-ids')).not.toBeInTheDocument();
        });
    });

    it('shows ROR badges for initial authors passed to the form', async () => {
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
                initialAuthors={[
                    {
                        type: 'person',
                        lastName: 'Existing Author',
                        affiliations: [
                            {
                                value: 'Historic Institute',
                                rorId: 'https://ror.org/02mhbdp94',
                            },
                        ],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureAuthorsOpen(user);

        const badgesContainer = await screen.findByTestId('author-0-affiliations-ror-ids');
        expect(badgesContainer).toHaveTextContent('https://ror.org/02mhbdp94');
    });

    it('supports adding, removing and managing multiple authors independently', { timeout: 60000 }, async () => {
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
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });

        await ensureAuthorsOpen(user);

        // Add the first author
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        // Add more authors - button changes to "Add another author"
        const getAddButtons = async () => await screen.findAllByRole('button', { name: /Add.*author/i });

        const authorGroup = screen.getByTestId('author-entries-group');

        const firstLastNameInput = within(authorGroup).getByRole('textbox', { name: /Last name/i });
        await user.clear(firstLastNameInput);
        await user.type(firstLastNameInput, 'First Author');

        await user.click((await getAddButtons())[0]);

        await waitFor(() => {
            expect(screen.getByRole('heading', { name: 'Author 2' })).toBeInTheDocument();
        });

        const secondLastNameInput = within(authorGroup).getAllByRole('textbox', { name: /Last name/i })[1];
        await user.clear(secondLastNameInput);
        await user.type(secondLastNameInput, 'Second Author');

        await user.click((await getAddButtons())[0]);

        await waitFor(() => {
            expect(screen.getByRole('heading', { name: 'Author 3' })).toBeInTheDocument();
        });

        const thirdLastNameInput = within(authorGroup).getAllByRole('textbox', { name: /Last name/i })[2];
        await user.clear(thirdLastNameInput);
        await user.type(thirdLastNameInput, 'Third Author');

        // Verify all three authors are present
        expect(screen.getByRole('heading', { name: 'Author 1' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Author 2' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Author 3' })).toBeInTheDocument();

        // Change second author to institution
        const secondAuthorType = screen.getAllByRole('combobox', { name: /Author type/i })[1];
        await user.click(secondAuthorType);
        await user.click(await screen.findByRole('option', { name: 'Institution' }));

        const institutionInput = screen.getByRole('textbox', { name: /Institution name/i });
        await user.type(institutionInput, 'Test University');

        // Verify first and third are still persons
        expect(within(authorGroup).getAllByRole('textbox', { name: /Last name/i })).toHaveLength(2);
        expect(within(authorGroup).getAllByRole('textbox', { name: /Last name/i })[0]).toHaveValue('First Author');
        expect(within(authorGroup).getAllByRole('textbox', { name: /Last name/i })[1]).toHaveValue('Third Author');

        // Set first author as contact person
        const firstContactCheckbox = screen.getAllByRole('checkbox', { name: /Contact person/i })[0];
        await user.click(firstContactCheckbox);

        await waitFor(() => {
            expect(screen.getByRole('textbox', { name: /Email address/i })).toBeInTheDocument();
        });

        await user.type(screen.getByRole('textbox', { name: /Email address/i }), 'first@example.com');
        await user.type(screen.getByRole('textbox', { name: /Website/i }), 'https://first.example.com');

        // Add affiliations to third author
        const thirdAffiliationInput = screen.getAllByTestId(/author-\d+-affiliations-input/)[2] as TagifyEnabledInput;

        await waitFor(() => {
            expect(thirdAffiliationInput.tagify).toBeTruthy();
        });

        const thirdAffiliationTagify = getTagifyInstance(thirdAffiliationInput);

        await act(async () => {
            thirdAffiliationTagify.addTags(['Institution X', 'Institution Y'], true, false);
        });

        const thirdAffiliationField = screen.getAllByTestId(/author-\d+-affiliations-field/)[2];
        await waitFor(() => {
            expect(thirdAffiliationField.querySelectorAll('.tagify__tag')).toHaveLength(2);
        });

        // Remove second author (institution)
        const removeButtons = screen.getAllByRole('button', { name: /Remove author \d/ });
        await user.click(removeButtons[1]);

        // Should now have 2 authors
        await waitFor(() => {
            expect(screen.getAllByRole('heading', { name: /Author \d/ })).toHaveLength(2);
        });

        expect(screen.getByRole('heading', { name: 'Author 1' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Author 2' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Author 3' })).not.toBeInTheDocument();

        // Former third author should now be second author
        expect(within(authorGroup).getAllByRole('textbox', { name: /Last name/i })[1]).toHaveValue('Third Author');

        // First author contact data should be preserved
        expect(screen.getByRole('textbox', { name: /Email address/i })).toHaveValue('first@example.com');
        expect(screen.getByRole('textbox', { name: /Website/i })).toHaveValue('https://first.example.com');

        // Former third author affiliations should be preserved
        const secondAffiliationInput = screen.getAllByTestId(/author-\d+-affiliations-input/)[1] as TagifyEnabledInput;
        const updatedAffiliationValues = getTagifyInstance(secondAffiliationInput)
            .value.map((tag) => tag.value)
            .filter((value): value is string => Boolean(value));
        expect(updatedAffiliationValues).toContain('Institution X');
        expect(updatedAffiliationValues).toContain('Institution Y');

        // Remove first author
        await user.click(screen.getAllByRole('button', { name: /Remove author \d/ })[0]);

        // Should now have 1 author
        await waitFor(() => {
            expect(screen.getAllByRole('heading', { name: /Author \d/ })).toHaveLength(1);
        });

        expect(screen.getByRole('heading', { name: 'Author 1' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Author 2' })).not.toBeInTheDocument();

        // Remaining author should be the former third author
        expect(within(authorGroup).getByRole('textbox', { name: /Last name/i })).toHaveValue('Third Author');

        // Affiliations should be preserved
        const finalAffiliationInput = screen.getByTestId('author-0-affiliations-input') as TagifyEnabledInput;
        const finalAffiliationValues = getTagifyInstance(finalAffiliationInput)
            .value.map((tag) => tag.value)
            .filter((value): value is string => Boolean(value));
        expect(finalAffiliationValues).toContain('Institution X');
        expect(finalAffiliationValues).toContain('Institution Y');
    });

    it('applies responsive layout for author inputs', async () => {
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
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureAuthorsOpen(user);

        // Add the first author before accessing author scope
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const authorsScope = await getAuthorScope();
        const typeField = screen.getByTestId('author-0-type-field');
        expect(typeField).toHaveClass('md:col-span-2');
        const typeTrigger = authorsScope.getByRole('combobox', { name: /Author type/i });
        expect(typeTrigger).toHaveClass('w-full');
        // Note: md:w-[8.5rem] is on the SelectField container via triggerClassName, not on the trigger element itself
        const orcidField = screen.getByTestId('author-0-orcid-field');
        expect(orcidField).toHaveClass('md:col-span-3');
        const orcidInput = authorsScope.getByRole('textbox', { name: /ORCID/i });
        expect(orcidInput).toHaveClass('w-full');
        // ORCID field uses full width within its 3-column container
        const authorGrid = screen.getByTestId('author-0-fields-grid');
        expect(authorGrid).toHaveClass('md:gap-x-3');
        // Add author button is available after the first author is added
        expect(await screen.findByRole('button', { name: /Add.*author/i })).toBeInTheDocument();
        const authorScopeForLast = await getAuthorScope();
        expect(authorScopeForLast.getByRole('textbox', { name: /Last name/i }).closest('div')).toHaveClass('md:col-span-3');
        const authorScopeForFirst = await getAuthorScope();
        expect(authorScopeForFirst.getByRole('textbox', { name: /First name/i }).closest('div')).toHaveClass('md:col-span-3');
        const contactField = screen.getByTestId('author-0-contact-field');
        expect(contactField).toHaveClass('md:col-span-1');
        expect(contactField).toHaveClass('flex');
        expect(contactField).toHaveClass('flex-col');
        expect(contactField).toHaveClass('items-start');
        expect(contactField).not.toHaveClass('pt-6');
        const affiliationGrid = screen.getByTestId('author-0-affiliations-grid');
        const affiliationContainer = screen.getByTestId('author-0-affiliations-field');
        expect(affiliationGrid).toHaveClass('md:grid-cols-12');
        expect(affiliationGrid).toHaveClass('md:gap-x-3');
        // Affiliations field spans full 12 columns when contact person is not selected
        expect(affiliationContainer).toHaveClass('md:col-span-12');
        expect(screen.queryByText('Use the 16-digit ORCID identifier when available.')).not.toBeInTheDocument();
        expect(screen.queryByText('Provide details for this author and their affiliations.')).not.toBeInTheDocument();
    });

    it('aligns contact fields alongside affiliations when marked as CP', async () => {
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
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });
        await ensureAuthorsOpen(user);

        // Add the first author before accessing checkbox
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const contactCheckbox = screen.getByRole('checkbox', { name: /Contact person/i });
        await user.click(contactCheckbox);

        const affiliationGrid = screen.getByTestId('author-0-affiliations-grid');
        const affiliationContainer = screen.getByTestId('author-0-affiliations-field');
        const emailContainer = screen.getByRole('textbox', { name: /Email address/i }).closest('div');
        const websiteContainer = screen.getByRole('textbox', { name: /Website/i }).closest('div');

        expect(affiliationGrid).toHaveClass('md:grid-cols-12');
        // Affiliations field uses md:col-span-6 when contact fields are visible
        expect(affiliationContainer).toHaveClass('md:col-span-6');
        expect(emailContainer).toHaveClass('md:col-span-3');
        expect(websiteContainer).toHaveClass('md:col-span-3');
    });

    it('places the Authors section after Licenses and Rights', async () => {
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
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        // Use getAllByRole and filter to avoid matching "Import authors from CSV" button
        const authorsButtons = screen.getAllByRole('button', { name: /Authors/i });
        const authorsTrigger = authorsButtons.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
        if (!authorsTrigger) throw new Error('Authors accordion trigger not found');

        const position = licensesTrigger.compareDocumentPosition(authorsTrigger);
        expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('shows contact guidance on hover while keeping the label compact', async () => {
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
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });

        await ensureAuthorsOpen(user);

        // Add the first author before accessing CP label
        const addFirstAuthorButton = await screen.findByRole('button', { name: /Add [Ff]irst [Aa]uthor/i });
        await user.click(addFirstAuthorButton);

        const contactLabel = screen.getByText('CP');
        expect(contactLabel).toBeVisible();

        await user.hover(contactLabel);

        const tooltip = await screen.findByRole('tooltip');
        expect(tooltip).toBeVisible();
        expect(tooltip).toHaveTextContent('Contact Person: Select if this author should be the primary contact.');

        const contactCheckbox = screen.getByRole('checkbox', { name: /Contact person/i });
        expect(contactCheckbox).toBeInTheDocument();
    });

    // TODO: Test skipped due to flaky timeout issues - needs investigation
    it.skip('requires an email address when a person author is marked as contact', { timeout: 60000 }, async () => {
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
            />,
        );

        const user = userEvent.setup({ pointerEventsCheck: 0 });

        const saveButton = screen.getByRole('button', { name: 'Validate' });

        const titleInput = screen.getByRole('textbox', { name: /Title/ });
        await user.type(titleInput, 'Contact Title');
        await user.type(screen.getByLabelText('Year', { exact: false }), '2025');
        await fillRequiredAuthor(user, 'Meyer');
        await fillRequiredContributor(user);

        await user.click(screen.getByLabelText('Resource Type', { exact: false }));
        await user.click(await screen.findByRole('option', { name: 'Dataset' }));

        await user.click(screen.getByLabelText('Language of Data', { exact: false }));
        await user.click(await screen.findByRole('option', { name: 'German' }));

        const licenseTrigger = screen.getAllByLabelText(/^License/, {
            selector: 'button',
        })[0];
        await user.click(licenseTrigger);
        await user.click(await screen.findByRole('option', { name: 'MIT License' }));

        await ensureAuthorsOpen(user);

        const contactCheckbox = screen.getByRole('checkbox', { name: /Contact person/i });
        await user.click(contactCheckbox);

        const emailInput = await screen.findByRole('textbox', { name: /Email address/i });
        expect(emailInput).toBeRequired();
        expect(screen.getByRole('textbox', { name: /Website/i })).toBeInTheDocument();
        expect(screen.queryByRole('textbox', { name: /Website \(optional\)/i })).not.toBeInTheDocument();
        expect(saveButton).toBeDisabled();

        await user.type(emailInput, 'contact@example.org');
        await fillRequiredAbstract(user);

        await waitFor(
            () => {
                expect(saveButton).toBeEnabled();
            },
            { timeout: 10000 },
        );
    });

    it('prefills DOI when initialDoi is provided', async () => {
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
                initialDoi="10.1234/abc"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('DOI')).toHaveValue('10.1234/abc');
    });

    describe('saved DOI editing (Issue #1315)', () => {
        it.each(['draft', 'curation', 'review'] as const)('keeps an authorized DOI editable in %s status', async (publicStatus) => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/original.001',
                initialPublicStatus: publicStatus,
                canEditDoi: true,
            });

            const doiInput = screen.getByLabelText('DOI');
            expect(doiInput).not.toHaveAttribute('readonly');

            await user.clear(doiInput);
            expect(doiInput).toHaveValue('');
            await user.type(doiInput, '10.5880/replacement.001');
            expect(doiInput).toHaveValue('10.5880/replacement.001');
        });

        it('locks a saved DOI when the user lacks edit permission before publication', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/beginner.001',
                initialPublicStatus: 'draft',
                canEditDoi: false,
            });

            expect(screen.getByLabelText('DOI')).toHaveAttribute('readonly');

            await user.hover(screen.getByText('DOI'));
            expect(await screen.findByText('You do not have permission to change this saved DOI.')).toBeInTheDocument();
        });

        it('locks an empty DOI field on a persisted resource when the user lacks edit permission', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialPublicStatus: 'curation',
                canEditDoi: false,
            });

            expect(screen.getByLabelText('DOI')).toHaveAttribute('readonly');

            await user.hover(screen.getByText('DOI'));
            expect(await screen.findByText('You do not have permission to change this saved DOI.')).toBeInTheDocument();
        });

        it('allows an authorized user to enter the first DOI on a persisted resource', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialPublicStatus: 'review',
                canEditDoi: true,
            });

            const doiInput = screen.getByLabelText('DOI');
            expect(doiInput).not.toHaveAttribute('readonly');

            await user.type(doiInput, '10.5880/first-persisted.001');
            expect(doiInput).toHaveValue('10.5880/first-persisted.001');
        });

        it('locks a published DOI for a non-admin even if an earlier capability is stale', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/published.001',
                initialPublicStatus: 'published',
                canEditDoi: true,
                isUserAdmin: false,
            });

            expect(screen.getByLabelText('DOI')).toHaveAttribute('readonly');

            await user.hover(screen.getByText('DOI'));
            expect(await screen.findByText('Published DOIs can only be changed by administrators.')).toBeInTheDocument();
        });

        it('allows an admin to edit a published DOI and warns about broken links', async () => {
            const user = userEvent.setup();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/admin.001',
                initialPublicStatus: 'published',
                canEditDoi: true,
                isUserAdmin: true,
            });

            expect(screen.getByLabelText('DOI')).not.toHaveAttribute('readonly');

            await user.hover(screen.getByText('DOI'));
            expect(
                await screen.findByText('As an administrator, you can edit this published DOI. Changing it can break existing links.'),
            ).toBeInTheDocument();
        });

        it('keeps first-time DOI entry editable for an unsaved resource', async () => {
            await renderDataCiteForm({
                initialDoi: '10.5880/imported.001',
                canEditDoi: false,
            });

            expect(screen.getByLabelText('DOI')).not.toHaveAttribute('readonly');
        });
    });

    it('prefills Year when initialYear is provided', async () => {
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
                initialYear="2024"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('Year', { exact: false })).toHaveValue(2024);
    });

    it('prefills Version when initialVersion is provided', async () => {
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
                initialVersion="1.5"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('Version')).toHaveValue('1.5');
    });

    it('accepts DataCite-style version 1.0 without inline validation errors', async () => {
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
            />,
        );

        const versionInput = screen.getByLabelText('Version');

        fireEvent.change(versionInput, { target: { value: '1.0' } });
        fireEvent.blur(versionInput);

        await waitFor(() => {
            expect(versionInput).toHaveValue('1.0');
        });

        expect(screen.queryByText('Version must not exceed 50 characters')).not.toBeInTheDocument();
    });

    it('applies the native 50 character limit on the Version input', async () => {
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
            />,
        );

        const versionInput = screen.getByLabelText('Version');

        expect(versionInput).toHaveAttribute('maxLength', '50');
    });

    it('prefills authors when initialAuthors are provided', async () => {
        const user = userEvent.setup();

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
                initialAuthors={[
                    {
                        type: 'person',
                        firstName: 'Sofia',
                        lastName: 'Hernandez',
                        orcid: 'https://orcid.org/0000-0002-2771-9344',
                        affiliations: [
                            {
                                value: 'GFZ Data Services',
                                rorId: 'https://ror.org/04wxnsj81',
                            },
                        ],
                    },
                    {
                        type: 'institution',
                        institutionName: 'Example Organization',
                        affiliations: [
                            {
                                value: 'Independent Collaboration',
                                rorId: null,
                            },
                        ],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureAuthorsOpen(user);

        const authorScope = await getAuthorScope();

        const firstNameInputs = authorScope.getAllByRole('textbox', {
            name: /First name/i,
        }) as HTMLInputElement[];
        expect(firstNameInputs[0]).toHaveValue('Sofia');

        const lastNameInputs = authorScope.getAllByRole('textbox', {
            name: /Last name/i,
        }) as HTMLInputElement[];
        expect(lastNameInputs[0]).toHaveValue('Hernandez');

        expect(authorScope.getByLabelText('ORCID')).toHaveValue('0000-0002-2771-9344');

        expect(authorScope.getByRole('textbox', { name: /Institution name/i }) as HTMLInputElement).toHaveValue('Example Organization');

        expect(screen.getAllByText('GFZ Data Services').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Independent Collaboration').length).toBeGreaterThan(0);
    });

    it('prefills contributors when initialContributors are provided', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialContributors={[
                    {
                        type: 'person',
                        roles: ['ContactPerson'],
                        orcid: 'https://orcid.org/0000-0001-5727-2427',
                        firstName: 'Ada',
                        lastName: 'Lovelace',
                        affiliations: [{ value: 'Example Affiliation', rorId: 'https://ror.org/04wxnsj81' }],
                    },
                    {
                        type: 'institution',
                        roles: ['Distributor'],
                        institutionName: 'Example Org',
                        affiliations: [{ value: 'Example Org', rorId: 'https://ror.org/03yrm5c26' }],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureContributorsOpen(user);

        const contributorRoleInput = screen.getByTestId('contributor-0-roles-input') as HTMLInputElement;
        expect(contributorRoleInput.value).toBe('Contact Person');

        const contributorSection = screen.getByRole('heading', { name: 'Contributor 1' }).closest('section') as HTMLElement;

        const contributorOrcidField = within(screen.getByTestId('contributor-0-orcid-field')).getByRole('textbox') as HTMLInputElement;
        expect(contributorOrcidField.value).toBe('0000-0001-5727-2427');

        const contributorFirstNameField = within(contributorSection).getByLabelText('First name', {
            selector: 'input',
        }) as HTMLInputElement;
        expect(contributorFirstNameField.value).toBe('Ada');

        const contributorLastNameField = within(contributorSection).getByRole('textbox', {
            name: /^Last name/,
        }) as HTMLInputElement;
        expect(contributorLastNameField.value).toBe('Lovelace');

        const contributorAffiliationsInput = screen.getByTestId('contributor-0-affiliations-input') as HTMLInputElement;
        expect(contributorAffiliationsInput.value).toBe('Example Affiliation');
        expect(screen.getByTestId('contributor-0-affiliations-ror-ids')).toBeInTheDocument();

        const institutionSection = screen.getByRole('heading', { name: 'Contributor 2' }).closest('section') as HTMLElement;

        const institutionRolesInput = screen.getByTestId('contributor-1-roles-input') as HTMLInputElement;
        expect(institutionRolesInput.value).toBe('Distributor');

        const institutionNameInput = within(institutionSection).getByRole('textbox', {
            name: /Institution name/i,
        }) as HTMLInputElement;
        expect(institutionNameInput.value).toBe('Example Org');

        const institutionAffiliationsInput = screen.getByTestId('contributor-1-affiliations-input') as HTMLInputElement;
        expect(institutionAffiliationsInput.value).toBe('Example Org');
        expect(screen.getByTestId('contributor-1-affiliations-ror-ids')).toBeInTheDocument();
    });

    it('prefills contributor role inputs with multiple roles', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialContributors={[
                    {
                        type: 'person',
                        roles: ['Contact Person', 'Data Curator'],
                        firstName: 'Ada',
                        lastName: 'Lovelace',
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureContributorsOpen(user);

        const contributorRoleInput = screen.getByTestId('contributor-0-roles-input') as HTMLInputElement;

        expect(contributorRoleInput.value).toBe('Contact Person, Data Curator');
    });

    it('treats research group contributors as institutions when roles require it', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialContributors={[
                    {
                        type: 'institution',
                        roles: ['ResearchGroup'],
                        institutionName: 'ExampleContributorRG',
                        affiliations: [
                            {
                                value: 'ExampleOrganization',
                                rorId: 'https://ror.org/03yrm5c26',
                            },
                        ],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureContributorsOpen(user);

        const contributorSection = screen.getByRole('heading', { name: 'Contributor 1' }).closest('section') as HTMLElement;

        const typeField = within(screen.getByTestId('contributor-0-type-field')).getByRole('combobox');
        expect(typeField).toHaveTextContent('Institution');

        const rolesInput = screen.getByTestId('contributor-0-roles-input') as HTMLInputElement;
        expect(rolesInput.value).toBe('Research Group');

        const institutionNameInput = within(contributorSection).getByDisplayValue('ExampleContributorRG') as HTMLInputElement;
        expect(institutionNameInput).toBeInTheDocument();

        expect(within(contributorSection).queryByLabelText('First name', { selector: 'input' })).not.toBeInTheDocument();
        expect(within(contributorSection).queryByLabelText('Last name', { selector: 'input' })).not.toBeInTheDocument();

        const affiliationsInput = screen.getByTestId('contributor-0-affiliations-input') as HTMLInputElement;
        expect(affiliationsInput.value).toBe('ExampleOrganization');

        const rorList = screen.getByTestId('contributor-0-affiliations-ror-ids');
        expect(within(rorList).getByText('https://ror.org/03yrm5c26')).toBeInTheDocument();
    });

    it('loads multiple affiliations for authors from old datasets correctly', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialAuthors={[
                    {
                        type: 'person',
                        firstName: 'Stefano',
                        lastName: 'Parolai',
                        orcid: 'https://orcid.org/0000-0002-9084-7488',
                        affiliations: [
                            {
                                value: 'GFZ German Research Centre for Geosciences, Potsdam, Germany',
                                rorId: 'https://ror.org/04z8jg394',
                            },
                            {
                                value: 'Seismological Research Centre of the OGS',
                                rorId: null,
                            },
                        ],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureAuthorsOpen(user);

        // Verify that multiple tags were created (not just one tag with all affiliations)
        const affiliationField = screen.getByTestId('author-0-affiliations-field');
        const tags = within(affiliationField)
            .getAllByRole('generic', { hidden: true })
            .filter((el) => el.classList.contains('tagify__tag'));

        // Should have exactly 2 separate tags
        expect(tags.length).toBe(2);

        // Verify the tag contents
        expect(tags[0]).toHaveTextContent('GFZ German Research Centre for Geosciences, Potsdam, Germany');
        expect(tags[1]).toHaveTextContent('Seismological Research Centre of the OGS');

        // Verify ROR IDs are displayed
        const rorIds = screen.getByTestId('author-0-affiliations-ror-ids');
        expect(rorIds).toBeInTheDocument();
        expect(within(rorIds).getByText('https://ror.org/04z8jg394')).toBeInTheDocument();
    });

    it('loads multiple affiliations for contributors from old datasets correctly', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialContributors={[
                    {
                        type: 'person',
                        firstName: 'Jean François',
                        lastName: 'Iffly',
                        roles: ['Data Collector', 'Data Curator'],
                        affiliations: [
                            {
                                value: 'Luxembourg Institute of Science and Technology',
                                rorId: null,
                            },
                            {
                                value: 'Catchment and Eco-Hydrology Group',
                                rorId: null,
                            },
                        ],
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await ensureContributorsOpen(user);

        // Verify that multiple tags were created (not just one tag with all affiliations)
        const affiliationField = screen.getByTestId('contributor-0-affiliations-field');
        const tags = within(affiliationField)
            .getAllByRole('generic', { hidden: true })
            .filter((el) => el.classList.contains('tagify__tag'));

        // Should have exactly 2 separate tags
        expect(tags.length).toBe(2);

        // Verify the tag contents
        expect(tags[0]).toHaveTextContent('Luxembourg Institute of Science and Technology');
        expect(tags[1]).toHaveTextContent('Catchment and Eco-Hydrology Group');
    });

    it('disables add license when entries list is empty', () => {
        expect(canAddLicense([])).toBe(false);
    });

    it('allows adding a license when the last entry is filled', () => {
        expect(canAddLicense([{ id: '1', license: 'MIT' }])).toBe(true);
    });

    it('prevents adding license when last entry is empty', () => {
        expect(
            canAddLicense([
                { id: '1', license: 'MIT' },
                { id: '2', license: '' },
            ]),
        ).toBe(false);
    });

    it('determines whether titles can be added', () => {
        expect(canAddTitle([])).toBe(false);
        expect(canAddTitle([{ id: '1', title: '', titleType: 'main-title' }])).toBe(false);
        expect(canAddTitle([{ id: '1', title: 'First', titleType: 'main-title' }])).toBe(true);
    });

    it('prefills Language when initialLanguage code is provided', async () => {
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
                initialLanguage="de"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('German');
    });

    it('allows an imported language selection to be cleared', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialLanguage="de"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const languageTrigger = screen.getByLabelText('Language of Data', { exact: false });
        expect(languageTrigger).toHaveTextContent('German');

        await user.click(languageTrigger);
        await user.click(await screen.findByRole('option', { name: 'Clear language selection' }));

        expect(languageTrigger).toHaveTextContent('Select language');

        await user.click(languageTrigger);
        expect(screen.queryByRole('option', { name: 'Clear language selection' })).not.toBeInTheDocument();
    });

    it('leaves Language empty when initialLanguage is missing', async () => {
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
            />,
        );
        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('Select language');
    });

    it('does not default Language when English is not the first option', async () => {
        const shuffledLanguages: Language[] = [
            { id: 2, code: 'de', name: 'German' },
            { id: 3, code: 'fr', name: 'French' },
            { id: 1, code: 'en', name: 'English' },
        ];

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={shuffledLanguages}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('Select language');
    });

    it('prefills Language when initialLanguage name is provided', async () => {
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
                initialLanguage="German"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('German');
    });

    it('prefills French when initialLanguage indicates French', async () => {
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
                initialLanguage="French"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('French');
    });

    it('does not fall back to the first language when English is unavailable', async () => {
        const limitedLanguages = [
            { id: 4, code: 'de', name: 'German' },
            { id: 5, code: 'fr', name: 'French' },
        ] satisfies Language[];

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={limitedLanguages}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('Select language');
    });

    it('leaves Language empty when languages include incomplete entries', async () => {
        const incompleteLanguages = [
            { id: 1, code: ' ', name: ' ' },
            { id: 2, code: 'en', name: 'English' },
            { id: 3, code: 'de', name: 'German' },
        ] satisfies Language[];

        await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={incompleteLanguages}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        expect(screen.getByLabelText('Language of Data', { exact: false })).toHaveTextContent('Select language');
    });

    it('prefills Resource Type when initialResourceType is provided', async () => {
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
                initialResourceType="1"
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByLabelText('Resource Type', { exact: false })).toHaveTextContent('Dataset');
    });

    it('prefills licenses when initialLicenses are provided', async () => {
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
                initialLicenses={['MIT', 'Apache-2.0']}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        const triggers = screen.getAllByLabelText(/^License/, { selector: 'button' });
        expect(triggers[0]).toHaveTextContent('MIT License');
        expect(triggers[1]).toHaveTextContent('Apache License 2.0');
    });

    it('marks year, resource type and license as required', async () => {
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
            />,
        );
        const yearInput = screen.getByLabelText('Year', { exact: false });
        expect(yearInput).toBeRequired();
        const resourceTrigger = screen.getByLabelText('Resource Type', { exact: false });
        expect(resourceTrigger).toHaveAttribute('aria-required', 'true');
        const licenseTriggers = screen.getAllByLabelText('License', { exact: false });
        const licenseTrigger = licenseTriggers.find((el) => el.tagName === 'BUTTON')!;
        expect(licenseTrigger).toHaveAttribute('aria-required', 'true');
        const yearLabel = screen.getAllByText('Year', { selector: 'label' })[0];
        const resourceLabel = screen.getAllByText('Resource Type', { selector: 'label' })[0];
        const licenseLabel2 = screen.getAllByText('License', { selector: 'label' })[0];
        expect(yearLabel).toHaveTextContent('*');
        expect(resourceLabel).toHaveTextContent('*');
        expect(licenseLabel2).toHaveTextContent('*');
    });

    it('marks title type as required for all titles', async () => {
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
            />,
        );
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        const firstTitleTypeTrigger = screen.getByRole('combobox', {
            name: /Title Type/,
        });
        expect(firstTitleTypeTrigger).toHaveAttribute('aria-required', 'true');
        const firstTitleTypeLabel = screen.getAllByText(/Title Type/, {
            selector: 'label',
        })[0];
        expect(firstTitleTypeLabel).toHaveTextContent('*');

        const titleInput = screen.getByRole('textbox', { name: /Title/ });
        await user.type(titleInput, 'Main Title');
        const addButton = screen.getByRole('button', { name: 'Add title' });
        await user.click(addButton);

        const typeTriggers = screen.getAllByRole('combobox', { name: /Title Type/ });
        expect(typeTriggers).toHaveLength(2);
        for (const trigger of typeTriggers) {
            expect(trigger).toHaveAttribute('aria-required', 'true');
        }

        const typeLabels = screen.getAllByText(/Title Type/, { selector: 'label' });
        expect(typeLabels).toHaveLength(2);
        typeLabels.forEach((label) => {
            expect(label).toHaveTextContent('*');
        });
    });

    it('marks only main title as required', async () => {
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
            />,
        );
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const firstInput = screen.getByRole('textbox', { name: /Title/ });
        expect(firstInput).toBeRequired();
        const addButton = screen.getByRole('button', { name: 'Add title' });
        await user.type(firstInput, 'My Title');
        await user.click(addButton);
        let inputs = screen.getAllByRole('textbox', { name: /Title/ });
        expect(inputs[1]).not.toBeRequired();
        let labels = screen.getAllByText(/Title/, { selector: 'label' }).filter((l) => ['Title', 'Title*'].includes(l.textContent?.trim() ?? ''));
        expect(labels[0]).toHaveTextContent('*');
        expect(labels[1]).not.toHaveTextContent('*');

        const typeTriggers = screen.getAllByRole('combobox', { name: /Title Type/ });
        await user.click(typeTriggers[0]);
        const subtitleOption = await screen.findByRole('option', { name: 'Subtitle' });
        await user.click(subtitleOption);
        await user.click(typeTriggers[1]);
        const mainOption = await screen.findByRole('option', { name: 'Main Title' });
        await user.click(mainOption);

        inputs = screen.getAllByRole('textbox', { name: /Title/ });
        labels = screen.getAllByText(/Title/, { selector: 'label' }).filter((l) => ['Title', 'Title*'].includes(l.textContent?.trim() ?? ''));
        expect(inputs[0]).not.toBeRequired();
        expect(inputs[1]).toBeRequired();
        expect(labels[0]).not.toHaveTextContent('*');
        expect(labels[1]).toHaveTextContent('*');
    });

    it('prefills titles when initialTitles are provided', async () => {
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
                initialTitles={[
                    { title: 'Example Title', titleType: 'main-title' },
                    { title: 'Example Subtitle', titleType: 'subtitle' },
                    { title: 'Example TranslatedTitle', titleType: 'translated-title' },
                    { title: 'Example AlternativeTitle', titleType: 'alternative-title' },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        const inputs = screen.getAllByRole('textbox', { name: /Title/ });
        expect(inputs[0]).toHaveValue('Example Title');
        expect(inputs[1]).toHaveValue('Example Subtitle');
        expect(inputs[2]).toHaveValue('Example TranslatedTitle');
        expect(inputs[3]).toHaveValue('Example AlternativeTitle');
        const selects = screen.getAllByRole('combobox', { name: /Title Type/ });
        expect(selects[0]).toHaveTextContent('Main Title');
        expect(selects[1]).toHaveTextContent('Subtitle');
        expect(selects[2]).toHaveTextContent('TranslatedTitle');
        expect(selects[3]).toHaveTextContent('Alternative Title');
    });

    it('prefills a single main title', async () => {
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
                initialTitles={[{ title: 'A mandatory Event', titleType: 'main-title' }]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );
        expect(screen.getByRole('textbox', { name: /Title/ })).toHaveValue('A mandatory Event');
        expect(screen.getByRole('combobox', { name: /Title Type/ })).toHaveTextContent('Main Title');
    });

    it('allows title rows beyond the former configured limit', async () => {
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
            />,
        );
        const user = userEvent.setup();
        const addButton = screen.getByRole('button', { name: 'Add title' });
        const firstInput = screen.getByRole('textbox', { name: /Title/ });
        await user.type(firstInput, 'One');
        await user.click(addButton);
        const secondInput = screen.getAllByRole('textbox', { name: /Title/ })[1];
        await user.type(secondInput, 'Two');
        await user.click(addButton);
        expect(screen.getAllByRole('textbox', { name: /Title/ })).toHaveLength(3);
        const thirdInput = screen.getAllByRole('textbox', { name: /Title/ })[2];
        await user.type(thirdInput, 'Three');
        expect(addButton).toBeEnabled();
    }, 10000);

    /**
     * Helper function to get the save operation axios.post call from the mock.
     * The save operation is a POST request to /editor/resources using axios.
     *
     * Returns data in a format compatible with old fetch-based tests:
     * [url, { body: JSON.stringify(data), headers, method: 'POST', credentials: 'same-origin' }]
     *
     * @returns The save call in fetch-compatible format, or null if no save call was found
     * @throws Error if multiple save calls are found (unexpected test scenario)
     */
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
                `Expected at most one save call, but found ${saveCalls.length}. ` +
                    `This might indicate a test issue or unintended form submissions.`,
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

    it('submits data and stays in the editor after local validation', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        const responseData = { message: 'Resource stored!' };

        (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({ data: responseData, status: 200 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'First Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const saveButton = screen.getByRole('button', { name: /^validate$/i });
        await fillRequiredAuthor(user);
        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);

        await user.click(saveButton);

        // axios.post(url, data, config) - check it was called with the URL
        expect(axios.post).toHaveBeenCalledWith(
            '/editor/resources',
            expect.any(Object), // data payload
            expect.objectContaining({
                headers: expect.objectContaining({
                    'Content-Type': 'application/json',
                    Accept: 'application/json',
                }),
            }),
        );

        // Get the save operation axios call
        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const fetchArgs = saveCall![1];
        expect(fetchArgs).toBeDefined();
        const headers = (fetchArgs as RequestInit).headers as Record<string, string>;

        // Note: In real usage, axios interceptors would add CSRF headers automatically.
        // In tests, we verify that axios.post is called with proper structure.
        expect(headers).toMatchObject({
            'Content-Type': 'application/json',
            Accept: 'application/json',
        });

        const body = JSON.parse((fetchArgs as RequestInit).body as string);
        expect(body).toMatchObject({
            year: 2024,
            resourceType: 1,
            accessLevel: 'open',
            language: '',
            titles: [
                {
                    title: 'First Title',
                    titleType: 'main-title',
                },
            ],
            licenses: ['MIT'],
        });
        expect(body.authors).toEqual([
            {
                type: 'person',
                orcid: null,
                firstName: null,
                lastName: 'Curator',
                email: null,
                website: null,
                isContact: false,
                affiliations: [],
                position: 0,
            },
        ]);

        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource stored!'));
        expect(mockRouterVisit).not.toHaveBeenCalled();
    });

    it('submits more than twenty historical MSL laboratories while the vocabulary is disabled', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const historicalLaboratories = Array.from({ length: 21 }, (_, index) => ({
            identifier: `historical-lab-${index + 1}`,
            name: `Historical Laboratory ${index + 1}`,
            affiliation_name: `Historical Institution ${index + 1}`,
            affiliation_ror: null,
        }));

        global.fetch = vi.fn((input: RequestInfo | URL) => {
            const url = input.toString();
            if (url.includes('/api/v1/vocabularies/thesauri-availability')) {
                return Promise.resolve(
                    createJsonResponse({
                        ...thesauriAvailabilityResponse,
                        msl_laboratories: { available: false },
                    }),
                );
            }

            return createDefaultFetchResponse(url);
        });
        (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
            data: { message: 'Resource stored!' },
            status: 200,
        });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Historical MSL Dataset', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                initialMslLaboratories={historicalLaboratories}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await waitFor(() => {
            expect(screen.getByText('Laboratory vocabulary unavailable')).toBeInTheDocument();
            expect(screen.getByText('Selected Laboratories (21)')).toBeInTheDocument();
        });

        await fillRequiredAuthor(user);
        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.mslLaboratories).toEqual(historicalLaboratories);
        expect(body.mslLaboratories).toHaveLength(21);
    });

    it('submits user-entered custom licenses in the payload', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Custom License Dataset', titleType: 'main-title' }]}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        if (licensesTrigger.getAttribute('aria-expanded') === 'false') {
            await user.click(licensesTrigger);
        }

        await user.click(screen.getByRole('button', { name: 'Custom' }));
        await user.type(screen.getByRole('textbox', { name: /^License name/ }), 'Community Data License');
        await user.type(screen.getByRole('textbox', { name: /^License text URL/ }), 'https://example.test/licenses/community-data');
        await user.click(screen.getByRole('button', { name: 'Catalog' }));
        await user.click(screen.getByRole('button', { name: 'Custom' }));

        expect(screen.getByRole('textbox', { name: /^License name/ })).toHaveValue('Community Data License');
        expect(screen.getByRole('textbox', { name: /^License text URL/ })).toHaveValue('https://example.test/licenses/community-data');

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.licenses).toEqual([]);
        expect(body.customLicenses).toEqual([
            {
                name: 'Community Data License',
                uri: 'https://example.test/licenses/community-data',
            },
        ]);
        expect(body.rawRights).toEqual([]);
    });

    it('restores an imported catalog license and excludes the inactive custom draft from the payload', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Catalog License Dataset', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        if (licensesTrigger.getAttribute('aria-expanded') === 'false') {
            await user.click(licensesTrigger);
        }

        expect(screen.getByLabelText(/^License/, { selector: 'button' })).toHaveTextContent('MIT License');

        await user.click(screen.getByRole('button', { name: 'Custom' }));
        await user.type(screen.getByRole('textbox', { name: /^License name/ }), 'Temporary Custom License');
        await user.type(screen.getByRole('textbox', { name: /^License text URL/ }), 'https://example.test/licenses/temporary');
        await user.click(screen.getByRole('button', { name: 'Catalog' }));

        expect(screen.getByLabelText(/^License/, { selector: 'button' })).toHaveTextContent('MIT License');

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.licenses).toEqual(['MIT']);
        expect(body.customLicenses).toEqual([]);
        expect(body.rawRights).toEqual([]);
    });

    it('indexes custom license inputs by custom payload order when catalog rows come first', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialLicenses={['MIT']}
                initialRawRights={[
                    {
                        sourceResourceRightId: 123,
                        rights: 'Imported Community License',
                        rightsUri: 'https://example.test/licenses/imported-community',
                        source: 'xml-upload',
                    },
                ]}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        if (licensesTrigger.getAttribute('aria-expanded') === 'false') {
            await user.click(licensesTrigger);
        }

        expect(screen.getByTestId('custom-license-name-0')).toHaveValue('Imported Community License');
        expect(screen.getByTestId('custom-license-uri-0')).toHaveValue('https://example.test/licenses/imported-community');
        expect(screen.queryByTestId('custom-license-name-1')).not.toBeInTheDocument();
        expect(screen.queryByTestId('custom-license-uri-1')).not.toBeInTheDocument();
    });

    it('accepts a complete later license when the first license row is blank', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Later License Dataset', titleType: 'main-title' }]}
                initialLicenses={['', 'MIT']}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(screen.queryByRole('button', { name: /^At least one License is required\.$/i })).not.toBeInTheDocument();
        expect(body.licenses).toEqual(['MIT']);
    });

    it('preserves imported raw rights without a URL as raw rights', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Text Only Rights Dataset', titleType: 'main-title' }]}
                initialRawRights={[
                    {
                        sourceResourceRightId: 456,
                        rights: 'HyMap imagery is available under commercial End User Licencing Agreements',
                        source: 'legacy-sumario',
                    },
                ]}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        if (licensesTrigger.getAttribute('aria-expanded') === 'false') {
            await user.click(licensesTrigger);
        }

        expect(screen.getByRole('textbox', { name: /^License name/ })).toHaveValue(
            'HyMap imagery is available under commercial End User Licencing Agreements',
        );
        const licenseTextUrlInput = screen.getByRole('textbox', { name: /^License text URL/ });
        expect(licenseTextUrlInput).toHaveValue('');
        expect(licenseTextUrlInput).not.toBeRequired();

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.customLicenses).toEqual([]);
        expect(body.rawRights).toEqual([
            {
                rights: 'HyMap imagery is available under commercial End User Licencing Agreements',
                rightsUri: null,
                source: 'legacy-sumario',
                sourceResourceRightId: 456,
            },
        ]);
    });

    it('round-trips imported raw rights as custom licenses with source row IDs', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Imported Rights Dataset', titleType: 'main-title' }]}
                initialRawRights={[
                    {
                        sourceResourceRightId: 123,
                        rights: 'Imported Community License',
                        rightsUri: 'https://example.test/licenses/imported-community',
                        source: 'xml-upload',
                    },
                ]}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const licensesTrigger = getAccordionTrigger(/Licenses and Rights/i);
        if (licensesTrigger.getAttribute('aria-expanded') === 'false') {
            await user.click(licensesTrigger);
        }

        await user.click(screen.getByRole('button', { name: 'Catalog' }));
        await user.click(screen.getByRole('button', { name: 'Custom' }));

        expect(screen.getByRole('textbox', { name: /^License name/ })).toHaveValue('Imported Community License');
        expect(screen.getByRole('textbox', { name: /^License text URL/ })).toHaveValue('https://example.test/licenses/imported-community');

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.customLicenses).toEqual([
            {
                name: 'Imported Community License',
                uri: 'https://example.test/licenses/imported-community',
                sourceResourceRightId: 123,
            },
        ]);
        expect(body.rawRights).toEqual([]);
    });

    it('includes the resource identifier when updating an existing dataset', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        const responseData = { message: 'Resource updated!' };
        (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({ data: responseData, status: 200 });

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
                initialYear="2025"
                initialResourceType="1"
                initialTitles={[{ title: 'Existing Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialResourceId=" 7 "
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const saveButton = screen.getByRole('button', { name: /^validate$/i });
        await fillRequiredAuthor(user);
        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);

        await user.click(saveButton);

        // axios.post is called once for saving (vocabularies use fetch)
        expect(axios.post).toHaveBeenCalledTimes(1);

        // Get the save operation fetch call
        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const fetchArgs = saveCall![1] as RequestInit;
        const body = JSON.parse(fetchArgs.body as string);

        expect(body).toMatchObject({
            resourceId: 7,
            year: 2025,
            resourceType: 1,
            licenses: ['MIT'],
        });
        expect(body.authors).toEqual([
            expect.objectContaining({
                type: 'person',
                lastName: 'Curator',
                position: 0,
            }),
        ]);

        await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource updated!'));
        expect(mockRouterVisit).not.toHaveBeenCalled();
    });

    it('serializes person and institution authors in the save payload', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        const responseData = { message: 'Stored' };
        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockResolvedValue({
            data: responseData,
            status: 200,
            statusText: 'OK',
        });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Dataset Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialAuthors={[
                    {
                        type: 'person',
                        firstName: 'Jane',
                        lastName: 'Doe',
                        email: 'jane@example.org',
                        website: 'https://jane.example',
                        isContact: true,
                        affiliations: [
                            { value: 'University A', rorId: 'https://ror.org/05fjyn938' },
                            { value: 'Consortium B', rorId: null },
                        ],
                    },
                    {
                        type: 'institution',
                        institutionName: 'Research Lab',
                        affiliations: [
                            { value: 'Parent Org', rorId: 'https://ror.org/03yrm5c26' },
                            { value: 'Another Org', rorId: null },
                        ],
                    },
                ]}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const saveButton = screen.getByRole('button', { name: /^validate$/i });
        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);

        await user.click(saveButton);

        // With initialAuthors that have ROR IDs, there may be additional fetch calls for ROR validation
        // The exact count may vary, so we just verify save was called
        expect(axios.post).toHaveBeenCalled();

        // Get the save operation fetch call
        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const fetchArgs = saveCall![1] as RequestInit;
        const body = JSON.parse(fetchArgs.body as string);

        expect(body.authors).toEqual([
            {
                type: 'person',
                orcid: null,
                firstName: 'Jane',
                lastName: 'Doe',
                email: 'jane@example.org',
                website: 'https://jane.example',
                isContact: true,
                affiliations: [
                    { value: 'University A', rorId: 'https://ror.org/05fjyn938' },
                    { value: 'Consortium B', rorId: null },
                ],
                position: 0,
            },
            {
                type: 'institution',
                institutionName: 'Research Lab',
                rorId: 'https://ror.org/03yrm5c26',
                affiliations: [
                    { value: 'Parent Org', rorId: 'https://ror.org/03yrm5c26' },
                    { value: 'Another Org', rorId: null },
                ],
                position: 1,
            },
        ]);
    });

    it('serializes an unstructured creator snapshot for a lossless editor save', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockResolvedValue({ data: { message: 'Stored' }, status: 200 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Snapshot Dataset', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialAuthors={[
                    {
                        type: 'person',
                        resourceCreatorId: 42,
                        firstName: null,
                        lastName: null,
                        nameSnapshot: 'The Artist',
                    },
                ]}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.authors).toEqual([
            expect.objectContaining({
                type: 'person',
                resourceCreatorId: 42,
                firstName: null,
                lastName: '',
                nameSnapshot: 'The Artist',
                position: 0,
            }),
        ]);
    });

    it('serializes a structured creator snapshot for a lossless editor save', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockResolvedValue({ data: { message: 'Stored' }, status: 200 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Structured Snapshot Dataset', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialAuthors={[
                    {
                        type: 'person',
                        resourceCreatorId: 42,
                        firstName: 'Philipp S.',
                        lastName: 'Sommer',
                        nameSnapshot: 'Philipp Sommer',
                    },
                ]}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);
        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        const saveCall = getSaveAxiosCall();
        expect(saveCall).toBeDefined();
        const body = JSON.parse((saveCall![1] as RequestInit).body as string);

        expect(body.authors).toEqual([
            expect.objectContaining({
                type: 'person',
                resourceCreatorId: 42,
                firstName: 'Philipp S.',
                lastName: 'Sommer',
                nameSnapshot: 'Philipp Sommer',
                position: 0,
            }),
        ]);
    });

    it('shows validation feedback when saving fails', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

        const validationResponse = {
            message: 'Validation failed',
            errors: {
                titles: ['A main title is required.'],
            },
        };

        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockRejectedValue({
            response: {
                status: 422,
                data: validationResponse,
            },
            isAxiosError: true,
        });

        const view = await render(
            <DataCiteForm
                resourceTypes={resourceTypes}
                titleTypes={titleTypes}
                dateTypes={dateTypes}
                licenses={licenses}
                languages={languages}
                contributorPersonRoles={contributorPersonRoles}
                contributorInstitutionRoles={contributorInstitutionRoles}
                authorRoles={authorRoles}
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[
                    { title: 'Primary Dataset', titleType: 'main-title' },
                    { title: 'Only Subtitle', titleType: 'subtitle' },
                ]}
                initialLicenses={['MIT']}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const saveButton = screen.getByRole('button', { name: /^validate$/i });
        await fillRequiredAuthor(user);
        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);

        vi.mocked(axios.put).mockClear();

        try {
            await user.click(saveButton);

            expect(axios.post).toHaveBeenCalledWith(
                '/editor/resources',
                expect.any(Object), // data payload
                expect.any(Object), // config (headers, etc.)
            );

            // Get the save operation axios call
            const saveCall = getSaveAxiosCall();
            expect(saveCall).toBeDefined();
            const fetchArgs = saveCall![1];
            expect(fetchArgs).toBeDefined();
            const headers = (fetchArgs as RequestInit).headers as Record<string, string>;

            // Note: In real usage, axios interceptors add CSRF headers.
            // In tests with mocked axios, we verify basic request structure.
            expect(headers).toMatchObject({
                'Content-Type': 'application/json',
                Accept: 'application/json',
            });

            const body = JSON.parse((fetchArgs as RequestInit).body as string);
            expect(body).toMatchObject({
                licenses: ['MIT'],
                titles: [
                    {
                        title: 'Primary Dataset',
                        titleType: 'main-title',
                    },
                    {
                        title: 'Only Subtitle',
                        titleType: 'subtitle',
                    },
                ],
            });

            await waitFor(() => expect(screen.getByTestId('global-validation-alert')).toHaveFocus());
            expect(screen.getByText('Validation failed')).toBeInTheDocument();
            const alert = screen.getByTestId('global-validation-alert');
            expect(alert).not.toBeNull();
            expect(screen.getByRole('button', { name: /^A main title is required\.$/i })).toBeInTheDocument();
            // Should NOT redirect on validation failure (Issue #624)
            expect(mockRouterVisit).not.toHaveBeenCalled();
            // Observe beyond the preference debounce: validation-driven expansion must not be persisted.
            await act(async () => {
                await new Promise((resolve) => setTimeout(resolve, 450));
            });
            expect(axios.put).not.toHaveBeenCalled();
            expect(mockRouterPut).not.toHaveBeenCalled();
        } finally {
            await act(async () => {
                view.unmount();
            });
        }
    });

    it('marks the datacenter field invalid for backend datacenter element errors', { timeout: 20000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const backendErrorDatacenters = [
            { id: 1, name: 'Invalid Datacenter' },
            { id: 2, name: 'Replacement Datacenter' },
        ];

        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockRejectedValue({
            response: {
                status: 422,
                data: {
                    message: 'Validation failed',
                    errors: {
                        'datacenters.0': ['Selected datacenter is invalid.'],
                    },
                },
            },
            isAxiosError: true,
        });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Primary Dataset', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                availableDatacenters={backendErrorDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user);

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /^Selected datacenter is invalid\.$/i })).toBeInTheDocument();
        });

        const datacenterSelect = screen.getByTestId('datacenter-select');
        expect(datacenterSelect).toHaveAttribute('aria-invalid', 'true');
        expect(datacenterSelect.parentElement).not.toBeNull();
        expect(within(datacenterSelect.parentElement!).getByText('Selected datacenter is invalid.')).toBeInTheDocument();

        await user.click(datacenterSelect);
        await user.click(screen.getByText('Replacement Datacenter'));

        await waitFor(() => {
            expect(datacenterSelect).toHaveAttribute('aria-invalid', 'false');
            expect(within(datacenterSelect.parentElement!).queryByText('Selected datacenter is invalid.')).not.toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /^Selected datacenter is invalid\.$/i })).not.toBeInTheDocument();
        });
    });

    it('renders client-side submit blockers as clickable navigation errors for datacenter selection', { timeout: 20000 }, async () => {
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            cb(performance.now());
            return 1;
        });

        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
                availableDatacenters={availableDatacenters}
            />,
        );

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user, 'This is a sufficiently long abstract for client-side validation coverage.');

        const datacenterSelect = screen.getByTestId('datacenter-select');
        const datacenterScrollSpy = vi.spyOn(datacenterSelect, 'scrollIntoView');

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /^A datacenter is required\.$/i })).toBeInTheDocument();
        });
        expect(axios.post).not.toHaveBeenCalled();
        expect(screen.getByText('Please complete all required fields before saving.')).toBeInTheDocument();
        await waitFor(() => {
            expect(datacenterScrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
        });

        datacenterScrollSpy.mockClear();

        await user.click(screen.getByRole('button', { name: /^A datacenter is required\.$/i }));

        await waitFor(() => {
            expect(datacenterScrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
        });
        expect(getResourceInfoSection()).toBeVisible();
        expect(getResourceInfoSection().querySelector('[data-slot="accordion-trigger"]')).toBeNull();
        expect(axios.put).not.toHaveBeenCalled();
        expect(mockRouterPut).not.toHaveBeenCalled();
    });

    it('clears the inline required datacenter error after a datacenter is selected', { timeout: 20000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
                availableDatacenters={availableDatacenters}
            />,
        );

        await fillRequiredAuthor(user);
        await fillRequiredAbstract(user, 'This is a sufficiently long abstract for datacenter inline error clearing.');

        const datacenterSelect = screen.getByTestId('datacenter-select');

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        await waitFor(() => {
            expect(datacenterSelect).toHaveAttribute('aria-invalid', 'true');
        });
        expect(datacenterSelect.parentElement).not.toBeNull();
        expect(within(datacenterSelect.parentElement!).getByText('A datacenter is required.')).toBeInTheDocument();

        await user.click(datacenterSelect);
        await user.click(screen.getByText('Test Datacenter'));

        await waitFor(() => {
            expect(datacenterSelect).toHaveAttribute('aria-invalid', 'false');
            expect(within(datacenterSelect.parentElement!).queryByText('A datacenter is required.')).not.toBeInTheDocument();
        });
    });

    it('reopens and scrolls to the authors section when a client-side author error is clicked', { timeout: 20000 }, async () => {
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            cb(performance.now());
            return 1;
        });

        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
                availableDatacenters={availableDatacenters}
            />,
        );

        await fillRequiredAbstract(user, 'This is a sufficiently long abstract for author navigation coverage.');

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        await waitFor(() => {
            expect(screen.getByRole('button', { name: /^At least one author is required\.$/i })).toBeInTheDocument();
        });
        expect(axios.post).not.toHaveBeenCalled();

        const authorsTrigger = getAccordionTrigger(/Authors/i);
        const authorsScrollSpy = vi.spyOn(authorsTrigger, 'scrollIntoView');

        await user.click(screen.getByRole('button', { name: /^At least one author is required\.$/i }));

        await waitFor(() => {
            expect(authorsTrigger).toHaveAttribute('aria-expanded', 'true');
            expect(authorsScrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
        });

        authorsScrollSpy.mockClear();
        await user.click(authorsTrigger);
        expect(authorsTrigger).toHaveAttribute('aria-expanded', 'false');

        await user.click(screen.getByRole('button', { name: /^At least one author is required\.$/i }));

        await waitFor(() => {
            expect(authorsTrigger).toHaveAttribute('aria-expanded', 'true');
            expect(authorsScrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
        });
    });

    it('shows clickable funding reference navigation errors before submit reaches the backend', { timeout: 20000 }, async () => {
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            cb(performance.now());
            return 1;
        });

        const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                initialDescriptions={[
                    {
                        type: 'Abstract',
                        description: 'This is a sufficiently long abstract for funding validation coverage.',
                    },
                ]}
                initialDatacenterId={1}
                initialFundingReferences={[
                    {
                        id: 'funding-1',
                        funderName: '',
                        funderIdentifier: '',
                        funderIdentifierType: null,
                        awardNumber: '',
                        awardUri: '',
                        awardTitle: '',
                        isExpanded: false,
                    },
                ]}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
                availableDatacenters={availableDatacenters}
            />,
        );

        await user.click(screen.getByRole('button', { name: /^validate$/i }));

        await waitFor(() => {
            expect(
                screen.getByRole('button', { name: /^Please fix the validation errors in the Funding References section before submitting\.$/i }),
            ).toBeInTheDocument();
        });
        expect(axios.post).not.toHaveBeenCalled();

        const fundingTrigger = getAccordionTrigger(/Funding References/i);
        await user.click(fundingTrigger);
        expect(fundingTrigger).toHaveAttribute('aria-expanded', 'false');
        await waitFor(() => {
            expect(axios.put).toHaveBeenCalled();
        });
        vi.mocked(axios.put).mockClear();

        const fundingScrollSpy = vi.spyOn(fundingTrigger, 'scrollIntoView');

        vi.useFakeTimers();
        const animationFrameSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
            cb(performance.now());
            return 1;
        });

        try {
            fireEvent.click(
                screen.getByRole('button', { name: /^Please fix the validation errors in the Funding References section before submitting\.$/i }),
            );
            expect(fundingTrigger).toHaveAttribute('aria-expanded', 'true');

            await act(async () => {
                await vi.advanceTimersByTimeAsync(200);
            });

            expect(fundingScrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });

            await act(async () => {
                await vi.advanceTimersByTimeAsync(250);
            });

            expect(axios.put).not.toHaveBeenCalled();
            expect(mockRouterPut).not.toHaveBeenCalled();
        } finally {
            animationFrameSpy.mockRestore();
            vi.useRealTimers();
        }
    });

    it('shows a network error message when saving throws', { timeout: 60000 }, async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        // Mock axios.post to throw a network error
        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        mockedAxios.post.mockRejectedValue(new Error('Network Error'));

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
                initialYear="2024"
                initialResourceType="1"
                initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                initialLicenses={['MIT']}
                availableDatacenters={availableDatacenters}
                initialDatacenterId={1}
                descriptionTypes={descriptionTypes}
                googleMapsApiKey="test-api-key"
            />,
        );

        const saveButton = screen.getByRole('button', { name: /^validate$/i });
        await fillRequiredAuthor(user);
        await fillRequiredContributor(user);
        await fillRequiredAbstract(user);

        await waitFor(() => expect(saveButton).toBeEnabled(), { timeout: 10000 });
        await user.click(saveButton);

        await waitFor(() => {
            expect(axios.post).toHaveBeenCalled();
        });

        // Use findAllByRole and filter to find the network error alert specifically
        const alerts = await screen.findAllByRole('alert');
        const networkErrorAlert = alerts.find((alert) => alert.textContent?.includes('A network error prevented saving the resource'));
        expect(networkErrorAlert).toBeDefined();
        expect(networkErrorAlert).toHaveTextContent('A network error prevented saving the resource. Please try again.');
        expect(consoleSpy).toHaveBeenCalledWith('Failed to save resource', expect.any(Error));
    });

    describe('Descriptions', () => {
        it('renders the Descriptions accordion section', async () => {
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
                />,
            );

            expect(getAccordionTrigger(/Descriptions/i)).toBeInTheDocument();
        });

        it('shows Abstract validation error when saving without Abstract (Issue #538)', async () => {
            const user = userEvent.setup();
            const { container } = await render(
                <DataCiteForm
                    resourceTypes={resourceTypes}
                    titleTypes={titleTypes}
                    dateTypes={dateTypes}
                    licenses={licenses}
                    languages={languages}
                    contributorPersonRoles={contributorPersonRoles}
                    contributorInstitutionRoles={contributorInstitutionRoles}
                    authorRoles={authorRoles}
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            // Save button should be enabled even without Abstract
            expect(saveButton).toBeEnabled();

            // Submit the form — should show validation error about missing Abstract
            const formElement = container.querySelector('form')!;
            await act(async () => {
                fireEvent.submit(formElement);
            });
            await waitFor(() => {
                expect(screen.getByRole('button', { name: /^Abstract is required\.$/i })).toBeInTheDocument();
            });
        });

        it('attaches the required error to the first Abstract after other description types', async () => {
            const { container } = await render(
                <DataCiteForm
                    resourceTypes={resourceTypes}
                    titleTypes={titleTypes}
                    dateTypes={dateTypes}
                    licenses={licenses}
                    languages={languages}
                    contributorPersonRoles={contributorPersonRoles}
                    contributorInstitutionRoles={contributorInstitutionRoles}
                    authorRoles={authorRoles}
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                    availableDatacenters={availableDatacenters}
                    initialDatacenterId={1}
                    initialDescriptions={[
                        { type: 'Methods', description: 'Methods remain optional.' },
                        { type: 'Abstract', description: '' },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const methodsTextarea = screen.getByPlaceholderText(/Describe the methods/i);
            const abstractTextarea = screen.getByPlaceholderText(/Enter a brief summary/i);

            fireEvent.submit(container.querySelector('form')!);

            await waitFor(() => expect(abstractTextarea).toHaveAttribute('aria-invalid', 'true'));
            expect(methodsTextarea).toHaveAttribute('aria-invalid', 'false');
            expect(screen.getAllByText('Abstract is required.').length).toBeGreaterThan(0);
        });

        it('shows the required error at group level when no Abstract entry exists', async () => {
            const { container } = await render(
                <DataCiteForm
                    resourceTypes={resourceTypes}
                    titleTypes={titleTypes}
                    dateTypes={dateTypes}
                    licenses={licenses}
                    languages={languages}
                    contributorPersonRoles={contributorPersonRoles}
                    contributorInstitutionRoles={contributorInstitutionRoles}
                    authorRoles={authorRoles}
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                    availableDatacenters={availableDatacenters}
                    initialDatacenterId={1}
                    initialDescriptions={[{ type: 'Methods', description: 'Methods remain optional.' }]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const methodsTextarea = screen.getByPlaceholderText(/Describe the methods/i);
            expect(screen.queryByPlaceholderText(/Enter a brief summary/i)).not.toBeInTheDocument();

            fireEvent.submit(container.querySelector('form')!);

            await waitFor(() => expect(screen.getAllByText('Abstract is required.').length).toBeGreaterThan(0));
            expect(methodsTextarea).toHaveAttribute('aria-invalid', 'false');
        });

        it('maps backend description indexes after empty UI entries are omitted from the payload', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockRejectedValue({
                response: {
                    status: 422,
                    data: {
                        message: 'Validation failed.',
                        errors: {
                            'descriptions.0.description': ['Backend rejected the submitted Abstract.'],
                        },
                    },
                },
                isAxiosError: true,
            });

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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                    availableDatacenters={availableDatacenters}
                    initialDatacenterId={1}
                    initialDescriptions={[
                        { type: 'Methods', description: '' },
                        {
                            type: 'Abstract',
                            description: 'This submitted Abstract is valid and contains more than fifty characters.',
                        },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const methodsTextarea = screen.getByPlaceholderText(/Describe the methods/i);
            const abstractTextarea = screen.getByPlaceholderText(/Enter a brief summary/i);

            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            await waitFor(() => {
                expect(abstractTextarea).toHaveAttribute('aria-invalid', 'true');
                expect(
                    within(abstractTextarea.closest('[data-testid="description-entry"]')!).getByText('Backend rejected the submitted Abstract.'),
                ).toBeInTheDocument();
            });
            expect(methodsTextarea).toHaveAttribute('aria-invalid', 'false');
            expect(mockedAxios.post.mock.calls[0][1].descriptions).toEqual([expect.objectContaining({ descriptionType: 'Abstract' })]);
        });

        it('maps backend errors inline for non-Abstract description entries', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockRejectedValue({
                response: {
                    status: 422,
                    data: {
                        message: 'Validation failed.',
                        errors: {
                            'descriptions.1.description': ['Backend rejected the submitted Methods description.'],
                        },
                    },
                },
                isAxiosError: true,
            });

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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                    availableDatacenters={availableDatacenters}
                    initialDatacenterId={1}
                    initialDescriptions={[
                        {
                            type: 'Abstract',
                            description: 'This submitted Abstract is valid and contains more than fifty characters.',
                        },
                        { type: 'Methods', description: 'Submitted methods description.' },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const abstractTextarea = screen.getByPlaceholderText(/Enter a brief summary/i);
            const methodsTextarea = screen.getByPlaceholderText(/Describe the methods/i);

            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            await waitFor(() => {
                expect(methodsTextarea).toHaveAttribute('aria-invalid', 'true');
                expect(
                    within(methodsTextarea.closest('[data-testid="description-entry"]')!).getByText(
                        'Backend rejected the submitted Methods description.',
                    ),
                ).toBeInTheDocument();
            });
            expect(abstractTextarea).toHaveAttribute('aria-invalid', 'false');
        });

        it('save button remains enabled when Abstract is filled', { timeout: 60000 }, async () => {
            const user = userEvent.setup();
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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);

            // Fill Abstract
            const abstractTextarea = screen.getByRole('textbox', { name: /Abstract/i });
            await user.type(abstractTextarea, 'This is a sufficiently long abstract for save button coverage.');

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await waitFor(() => expect(saveButton).toBeEnabled());
        });

        it('accepts a non-empty Abstract shorter than 50 characters', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableDatacenters={availableDatacenters}
                    initialDatacenterId={1}
                    initialAuthors={[
                        {
                            type: 'person',
                            lastName: 'Curator',
                        },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const abstractTextarea = screen.getByRole('textbox', { name: /Abstract/i });
            await user.type(abstractTextarea, 'Short abstract');

            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            await waitFor(() => {
                expect(getSaveAxiosCall()).toBeDefined();
            });

            const saveCall = getSaveAxiosCall();
            const body = JSON.parse((saveCall![1] as RequestInit).body as string);

            expect(screen.queryByText(/Abstract must be at least/i)).not.toBeInTheDocument();
            expect(body.descriptions).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        descriptionType: 'Abstract',
                        description: 'Short abstract',
                    }),
                ]),
            );
        });

        it('accepts short Abstracts when repeated Abstracts are validated', async () => {
            const user = userEvent.setup();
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
                    initialDescriptions={[
                        {
                            type: 'Abstract',
                            description: 'This first Abstract is valid and contains more than fifty characters.',
                        },
                        {
                            type: 'Abstract',
                            description: 'This second Abstract initially contains enough characters to be valid.',
                        },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            const firstAbstract = screen.getByPlaceholderText(/Enter a brief summary/i);
            await user.click(screen.getByRole('tab', { name: 'Language not specified 2' }));
            const secondAbstract = screen.getByPlaceholderText(/Enter a brief summary/i);
            await user.clear(secondAbstract);
            await user.type(secondAbstract, 'Too short');
            await user.tab();

            await waitFor(() => {
                expect(secondAbstract).toHaveAttribute('aria-invalid', 'false');
            });
            expect(screen.queryByText(/Abstract 2 must be at least/i)).not.toBeInTheDocument();
            expect(firstAbstract).not.toBeInTheDocument();

            await user.click(screen.getByRole('tab', { name: 'Language not specified 1' }));
            expect(screen.getByPlaceholderText(/Enter a brief summary/i)).toHaveAttribute('aria-invalid', 'false');
        });

        it('blocks Save & Validate when an Abstract exceeds 17,500 characters', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableDatacenters={availableDatacenters}
                    initialDatacenterId={1}
                    initialAuthors={[{ type: 'person', lastName: 'Curator' }]}
                    initialDescriptions={[{ type: 'Abstract', description: 'x'.repeat(17_501) }]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            await waitFor(() => {
                expect(screen.getByRole('button', { name: /Abstract must not exceed 17500 characters \(current: 17501\)/i })).toBeInTheDocument();
            });
            expect(getSaveAxiosCall()).toBeNull();
        });

        it('includes descriptions in the payload when submitting', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const responseData = { message: 'Success', resource: { id: 1 } };
            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({ data: responseData, status: 200 });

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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableDatacenters={availableDatacenters}
                    initialDatacenterId={1}
                    initialDescriptions={[
                        {
                            type: 'Abstract',
                            description: 'This is a sufficiently long abstract for payload submission tests.',
                            language: 'en',
                        },
                        { type: 'Methods', description: 'First test methodology', language: 'en' },
                        { type: 'Methods', description: 'Second test methodology', language: 'de' },
                    ]}
                    initialDates={[
                        {
                            dateType: 'collected',
                            dateMode: 'single',
                            startDate: '2024-01-15',
                            endDate: '',
                            dateInformation: 'First collection event',
                        },
                        {
                            dateType: 'collected',
                            dateMode: 'single',
                            startDate: '2024-02-15',
                            endDate: '',
                            dateInformation: 'Second collection event',
                        },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);

            const methodsGroup = screen.getAllByTestId('description-entry').find((element) => element.dataset.descriptionType === 'Methods');
            expect(methodsGroup).toBeDefined();
            expect(within(methodsGroup!).getByRole('tab', { name: 'English (en)' })).toBeInTheDocument();
            expect(within(methodsGroup!).getByRole('tab', { name: 'German (de)' })).toBeInTheDocument();

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await waitFor(() => expect(saveButton).toBeEnabled());
            await user.click(saveButton);

            await waitFor(() => {
                expect(axios.post).toHaveBeenCalled();
            });

            // Get the save operation fetch call
            const fetchCall = getSaveAxiosCall();
            expect(fetchCall).toBeDefined();
            const requestBody = JSON.parse(fetchCall![1].body);

            expect(requestBody.descriptions).toBeDefined();
            expect(requestBody.descriptions).toHaveLength(3);
            expect(requestBody.descriptions).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        descriptionType: 'Abstract',
                        description: 'This is a sufficiently long abstract for payload submission tests.',
                        language: 'en',
                    }),
                    expect.objectContaining({
                        descriptionType: 'Methods',
                        description: 'First test methodology',
                        language: 'en',
                    }),
                    expect.objectContaining({
                        descriptionType: 'Methods',
                        description: 'Second test methodology',
                        language: 'de',
                    }),
                ]),
            );
            expect(requestBody.dates).toEqual([
                expect.objectContaining({
                    dateType: 'collected',
                    startDate: '2024-01-15',
                    dateInformation: 'First collection event',
                }),
                expect.objectContaining({
                    dateType: 'collected',
                    startDate: '2024-02-15',
                    dateInformation: 'Second collection event',
                }),
            ]);
        }); // Increased timeout for this long-running test with multiple user interactions

        it('does not include empty descriptions in the payload', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const responseData = { message: 'Success', resource: { id: 1 } };
            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({ data: responseData, status: 200 });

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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableDatacenters={availableDatacenters}
                    initialDatacenterId={1}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);

            // Fill only Abstract
            const abstractTextarea = screen.getByRole('textbox', { name: /Abstract/i });
            await user.type(abstractTextarea, 'This is a sufficiently long abstract for payload submission tests.');

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await waitFor(() => expect(saveButton).toBeEnabled());
            await user.click(saveButton);

            await waitFor(() => {
                expect(axios.post).toHaveBeenCalled();
            });

            // Get the save operation fetch call
            const fetchCall = getSaveAxiosCall();
            expect(fetchCall).toBeDefined();
            const requestBody = JSON.parse(fetchCall![1].body);

            expect(requestBody.descriptions).toBeDefined();
            expect(requestBody.descriptions).toHaveLength(1);
            expect(requestBody.descriptions[0]).toEqual({
                descriptionType: 'Abstract',
                description: 'This is a sufficiently long abstract for payload submission tests.',
                language: null,
            });
        });

        it('trims whitespace from description values', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const responseData = { message: 'Success', resource: { id: 1 } };
            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({ data: responseData, status: 200 });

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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Primary Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableDatacenters={availableDatacenters}
                    initialDatacenterId={1}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);

            // Fill Abstract with whitespace
            const abstractTextarea = screen.getByRole('textbox', { name: /Abstract/i });
            await user.type(abstractTextarea, '   This is a sufficiently long abstract with spaces for trimming tests.   ');

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await waitFor(() => expect(saveButton).toBeEnabled());
            await user.click(saveButton);

            await waitFor(() => {
                expect(axios.post).toHaveBeenCalled();
            });

            // Get the save operation fetch call
            const fetchCall = getSaveAxiosCall();
            expect(fetchCall).toBeDefined();
            const requestBody = JSON.parse(fetchCall![1].body);

            expect(requestBody.descriptions[0].description).toBe('This is a sufficiently long abstract with spaces for trimming tests.');
        });
    });

    describe('Dates Form Group', () => {
        const savedResource: Partial<DataCiteFormProps> = {
            initialResourceId: '42',
            initialYear: '2019',
            initialResourceType: '1',
            initialAccessLevel: 'open',
            initialTitles: [{ title: 'Historical and projected dataset dates', titleType: 'main-title' }],
            initialLicenses: ['MIT'],
            initialAuthors: [{ type: 'person', firstName: 'Jane', lastName: 'Doe', isContact: true, email: 'jane@example.org' }],
            initialDescriptions: [
                { type: 'Abstract', description: 'A complete abstract describing historical observations and projected model results.' },
            ],
            availableDatacenters,
            initialDatacenterId: 1,
        };

        const dateRow = (rowNumber: number) => within(screen.getByRole('group', { name: `Date entry ${rowNumber}` }));

        it.each(['draft', 'validate'] as const)(
            'saves the reported historical and projected date rows through %s',
            { timeout: 60000 },
            async (mode) => {
                const user = userEvent.setup({ pointerEventsCheck: 0 });
                const dates: DataCiteFormProps['initialDates'] = [
                    { dateType: 'other', dateMode: 'range', startDate: '2006', endDate: '2099' },
                    { dateType: 'collected', dateMode: 'range', startDate: '2100', endDate: '2299' },
                    { dateType: 'collected', dateMode: 'range', startDate: '1861', endDate: '2005' },
                    { dateType: 'collected', dateMode: 'range', startDate: '1661', endDate: '1860' },
                    { dateType: 'created', dateMode: 'single', startDate: '2017', endDate: '' },
                ];
                await renderDataCiteForm({ ...savedResource, initialDates: dates });
                await ensureDatesOpen(user);
                await user.click(mode === 'draft' ? screen.getByTestId('save-draft-button') : screen.getByRole('button', { name: /^validate$/i }));
                const endpoint = mode === 'draft' ? '/editor/resources/draft' : '/editor/resources';
                await waitFor(() => expect(axios.post).toHaveBeenCalledWith(endpoint, expect.any(Object), expect.any(Object)));
                const payload = vi.mocked(axios.post).mock.calls.find(([url]) => url === endpoint)![1] as { dates: unknown[]; accessLevel: string };
                expect(payload.dates).toEqual(dates.map((date) => ({ ...date, endDate: date.endDate || null })));
                expect(payload.accessLevel).toBe('open');
                expect(screen.queryByText('Date validation issues')).not.toBeInTheDocument();
            },
        );

        it.each(['Collected', 'Valid', 'Other'])(
            'serializes both future %s timestamps without enabling an embargo',
            { timeout: 60000 },
            async (dateType) => {
                const user = userEvent.setup({ pointerEventsCheck: 0 });
                await renderDataCiteForm({
                    initialTitles: [{ title: 'Future model results', titleType: 'main-title' }],
                    initialAccessLevel: 'open',
                    initialDates: [{ dateType, dateMode: 'range', startDate: '2299-01-01T09:30:45+02:00', endDate: '9999-12-31T23:59:59Z' }],
                });
                await user.click(screen.getByTestId('save-draft-button'));
                await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/editor/resources/draft', expect.any(Object), expect.any(Object)));
                const payload = vi.mocked(axios.post).mock.calls.find(([url]) => url === '/editor/resources/draft')![1] as {
                    dates: unknown[];
                    accessLevel: string;
                };
                expect(payload).toMatchObject({
                    accessLevel: 'open',
                    dates: [
                        {
                            dateType: dateType.toLowerCase(),
                            dateMode: 'range',
                            startDate: '2299-01-01T09:30:45+02:00',
                            endDate: '9999-12-31T23:59:59Z',
                        },
                    ],
                });
            },
        );

        const getEditorDateInputs = () =>
            Array.from(document.querySelectorAll<HTMLInputElement>('input[id$="-date"], input[id$="-startDate"], input[id$="-endDate"]'));

        it.each([true, false])('locks stored Submitted dates even when the type is inactive (active: %s)', async (isActive) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDates: [
                    { dateType: 'Created', startDate: '2019', endDate: '' },
                    { dateType: 'SUBMITTED', startDate: '2020-01-15T09:30:00+01:00', endDate: '' },
                ],
                dateTypes: [
                    ...(isActive ? [{ id: 1, name: 'Submitted', slug: 'Submitted', description: '' }] : []),
                    { id: 2, name: 'Collected', slug: 'Collected', description: '' },
                    { id: 3, name: 'Created', slug: 'Created', description: '' },
                ],
            });
            await ensureDatesOpen(user);

            expect(dateRow(2).getByRole('button', { name: 'Remove date' })).toBeDisabled();
            await user.click(dateRow(1).getByRole('button', { name: 'Remove date' }));
            expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeDisabled();
            expect(screen.getByRole('textbox', { name: 'Date' })).toBeDisabled();
            expect(screen.getByRole('textbox', { name: 'Date' })).toHaveValue('2020-01-15');
            expect(screen.getByRole('combobox', { name: 'Date Type' })).toBeDisabled();
            expect(screen.getByRole('combobox', { name: 'Date Type' })).toHaveTextContent('Submitted');
            expect(screen.getByLabelText('Time (optional)')).toHaveValue('09:30:00');

            await user.click(screen.getByRole('button', { name: /^add date$/i }));
            const selects = screen.getAllByRole('combobox', { name: 'Date Type' });
            expect(selects[1]).toHaveTextContent('Collected');
            expect(screen.getAllByRole('textbox', { name: 'Date' })[1]).toBeEnabled();
            await user.click(selects[1]);
            expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Collected', 'Created']);
        });

        it('does not add a duplicate when Submitted is the only enabled date type', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                initialResourceId: '42',
                initialDates: [{ dateType: 'Submitted', startDate: '2020', endDate: '' }],
                dateTypes: [{ id: 1, name: 'Submitted', slug: 'Submitted', description: '' }],
            });
            await ensureDatesOpen(user);
            const add = screen.getByRole('button', { name: /^add date$/i });
            expect(add).toBeDisabled();
            await user.click(add);
            expect(screen.getAllByRole('textbox', { name: 'Date' })).toHaveLength(1);
        });

        it('allows a missing Submitted date to be added and locks it after its first draft save', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { resource: { id: 42 } }, status: 200 });
            await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'Resource without submission date', titleType: 'main-title' }],
                initialDates: [{ dateType: 'Created', startDate: '2020', endDate: '' }],
                dateTypes: [
                    { id: 1, name: 'Submitted', slug: 'Submitted', description: '' },
                    { id: 2, name: 'Created', slug: 'Created', description: '' },
                ],
            });
            await ensureDatesOpen(user);
            await user.click(screen.getByRole('button', { name: /^add date$/i }));
            await user.click(dateRow(2).getByRole('button', { name: 'Remove date' }));
            expect(screen.getAllByRole('combobox', { name: 'Date Type' })).toHaveLength(1);
            await user.click(screen.getByRole('button', { name: /^add date$/i }));
            const submittedInput = screen.getAllByRole('textbox', { name: 'Date' })[1];
            const submittedType = screen.getAllByRole('combobox', { name: 'Date Type' })[1];
            expect(submittedType).toHaveTextContent('Submitted');
            expect(submittedType).toBeEnabled();
            await user.type(submittedInput, '2020-02-15');
            await user.tab();
            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => expect(submittedInput).toBeDisabled());
            expect(submittedType).toBeDisabled();
            expect(dateRow(2).getByRole('button', { name: 'Remove date' })).toBeDisabled();
            expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeEnabled();
            expect(mockedAxios.post.mock.calls.find(([url]) => url === '/editor/resources/draft')?.[1].dates).toContainEqual(
                expect.objectContaining({ dateType: 'submitted', startDate: '2020-02-15' }),
            );
        });

        it('keeps an imported Submitted value editable after a failed save and locks it after a successful retry', async () => {
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});

            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockRejectedValueOnce(new Error('Save failed'));
            await renderDataCiteForm({
                initialTitles: [{ title: 'XML-imported resource', titleType: 'main-title' }],
                hasUnpersistedPrefill: true,
                initialDates: [{ dateType: 'Submitted', startDate: '2020-01-15', endDate: '' }],
            });
            await ensureDatesOpen(user);
            const dateInput = screen.getByRole('textbox', { name: 'Date' });
            expect(dateInput).toBeEnabled();
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(screen.getByTestId('save-draft-button')).toBeEnabled());
            expect(mockedAxios.post).toHaveBeenCalledOnce();
            expect(dateInput).toBeEnabled();
            expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeEnabled();

            mockedAxios.post.mockResolvedValue({ data: { resource: { id: 42 } }, status: 201 });
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(dateInput).toBeDisabled());
            expect(dateInput).toHaveValue('2020-01-15');
            expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeDisabled();

            expect(diagnostic).toHaveBeenCalledExactlyOnceWith('Failed to save draft', expect.objectContaining({ message: 'Save failed' }));
        });

        it.each(['edited', 'removed'])('restores and locks the saved Submitted value if it was %s while a save was in flight', async (change) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const response = createDeferred<{ data: { resource: { id: number } }; status: number }>();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockReturnValue(response.promise);
            await renderDataCiteForm({
                initialTitles: [{ title: 'Submission snapshot', titleType: 'main-title' }],
                initialDates: [{ dateType: 'Submitted', startDate: '2020-01-15', endDate: '' }],
            });
            await ensureDatesOpen(user);
            const dateInput = screen.getByRole('textbox', { name: 'Date' });
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledOnce());
            if (change === 'removed') {
                await user.click(dateRow(1).getByRole('button', { name: 'Remove date' }));
                expect(screen.getByRole('status', { name: 'No dates added' })).toBeInTheDocument();
            } else {
                await user.clear(dateInput);
                await user.type(dateInput, '2021-01-15');
                expect(dateInput).toHaveValue('2021-01-15');
            }
            await act(async () => response.resolve({ data: { resource: { id: 42 } }, status: 201 }));

            const savedInput = dateRow(1).getByRole('textbox', { name: 'Date' });
            expect(savedInput).toBeDisabled();
            expect(savedInput).toHaveValue('2020-01-15');
            expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeDisabled();
        });

        it('locks the first Submitted value after autosave succeeds', async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { resource: { id: 42 } }, status: 201 });
            const view = await renderDataCiteForm({
                initialTitles: [{ title: 'Autosaved submission', titleType: 'main-title' }],
                initialDates: [{ dateType: 'Submitted', startDate: '2020-01-15', endDate: '' }],
                hasUnpersistedPrefill: true,
            });
            try {
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                });
                expect(mockedAxios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ intent: 'autosave' }),
                    expect.any(Object),
                );
                // Open the accordion after returning to real timers so userEvent can complete.
                vi.useRealTimers();
                await ensureDatesOpen(userEvent.setup({ pointerEventsCheck: 0 }));
                expect(screen.getByRole('textbox', { name: 'Date' })).toBeDisabled();
                expect(dateRow(1).getByRole('button', { name: 'Remove date' })).toBeDisabled();
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('renders the Dates accordion section', async () => {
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
                />,
            );

            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const datesTrigger = await ensureDatesOpen(user);
            expect(datesTrigger).toBeInTheDocument();
            expect(datesTrigger).toHaveAttribute('aria-expanded', 'true');
        });

        it('starts with an empty dates array when no editable dates are provided', async () => {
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
                />,
            );

            // No date fields should be present by default.
            const dateInputs = document.querySelectorAll('input[type="date"]');
            expect(dateInputs).toHaveLength(0);
        });

        it('preserves date type usage order and defaults new rows to the first editable type', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                dateTypes: [
                    { id: 1, name: 'Accepted', slug: 'Accepted', description: '' },
                    { id: 2, name: 'Issued', slug: 'Issued', description: '' },
                    { id: 3, name: 'Updated', slug: 'Updated', description: '' },
                    { id: 4, name: 'Coverage', slug: 'Coverage', description: '' },
                    { id: 5, name: 'Withdrawn', slug: 'Withdrawn', description: '' },
                    { id: 6, name: 'Created', slug: 'Created', description: '' },
                    { id: 7, name: 'Collected', slug: 'Collected', description: '' },
                    { id: 8, name: 'Available', slug: 'Available', description: '' },
                ],
            });
            await ensureDatesOpen(user);
            expect(screen.queryByRole('combobox', { name: 'Date Type' })).not.toBeInTheDocument();

            await user.click(screen.getByRole('button', { name: /^add date$/i }));
            const dateTypeSelect = screen.getByRole('combobox', { name: 'Date Type' });
            expect(dateTypeSelect).toHaveTextContent('Withdrawn');

            await user.click(dateTypeSelect);
            expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Withdrawn', 'Created', 'Collected', 'Available']);
            await user.click(screen.getByRole('option', { name: 'Collected' }));
            await user.type(screen.getByRole('textbox', { name: 'Date' }), '2020-01-01');
            await user.tab();
            await user.click(screen.getByRole('button', { name: /^add date$/i }));

            const dateTypeSelects = screen.getAllByRole('combobox', { name: 'Date Type' });
            expect(dateTypeSelects).toHaveLength(2);
            expect(dateTypeSelects[0]).toHaveTextContent('Collected');
            expect(dateTypeSelects[1]).toHaveTextContent('Withdrawn');
        });

        it('keeps imported date types when usage order changes while using the new order for added rows', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const props: Partial<DataCiteFormProps> = {
                dateTypes: [
                    { id: 1, name: 'Collected', slug: 'Collected', description: '' },
                    { id: 2, name: 'Created', slug: 'Created', description: '' },
                ],
                initialDates: [{ dateType: 'Created', startDate: '2020-01-01', endDate: '' }],
            };
            const view = await renderDataCiteForm(props);
            await ensureDatesOpen(user);
            expect(screen.getByRole('combobox', { name: 'Date Type' })).toHaveTextContent('Created');

            view.rerender(
                <DataCiteForm
                    resourceTypes={resourceTypes}
                    titleTypes={titleTypes}
                    dateTypes={[
                        { id: 1, name: 'Withdrawn', slug: 'Withdrawn', description: '' },
                        { id: 2, name: 'Created', slug: 'Created', description: '' },
                        { id: 3, name: 'Collected', slug: 'Collected', description: '' },
                    ]}
                    licenses={licenses}
                    languages={languages}
                    contributorPersonRoles={contributorPersonRoles}
                    contributorInstitutionRoles={contributorInstitutionRoles}
                    authorRoles={authorRoles}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                    initialDates={props.initialDates}
                />,
            );
            await user.click(screen.getByRole('button', { name: /^add date$/i }));

            const dateTypeSelects = screen.getAllByRole('combobox', { name: 'Date Type' });
            expect(dateTypeSelects[0]).toHaveTextContent('Created');
            expect(dateTypeSelects[1]).toHaveTextContent('Withdrawn');
            expect(screen.getAllByRole('textbox', { name: 'Date' })[0]).toHaveValue('2020-01-01');
        });

        it('supports adding date types (excludes accepted, issued, updated, and coverage)', async () => {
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
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const addButton = screen.getByRole('button', { name: 'Add Date' });
            await user.click(addButton);

            // The new row has a text input; the date type still uses a select.
            const allComboboxes = screen.getAllByRole('combobox');
            const datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes.length).toBeGreaterThanOrEqual(1);

            // Verify system-managed date types are not available, while Created is editable.
            const dateTypeTriggers = allComboboxes.filter((el) => el.getAttribute('id')?.includes('dateType'));
            await user.click(dateTypeTriggers[0]);

            const acceptedOption = screen.queryByRole('option', { name: 'Accepted' });
            const issuedOption = screen.queryByRole('option', { name: 'Issued' });
            const updatedOption = screen.queryByRole('option', { name: 'Updated' });
            const coverageOption = screen.queryByRole('option', { name: 'Coverage' });
            const createdOption = screen.queryByRole('option', { name: 'Created' });
            expect(acceptedOption).not.toBeInTheDocument();
            expect(issuedOption).not.toBeInTheDocument();
            expect(updatedOption).not.toBeInTheDocument();
            expect(coverageOption).not.toBeInTheDocument();
            expect(createdOption).toBeInTheDocument();
        });

        it('saves a future Available date entered with the seeded slug for Embargoed access', { timeout: 60000 }, async () => {
            vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('de-DE');
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const futureYear = new Date().getFullYear() + 2;
            const futureIso = `${futureYear}-10-12`;

            await renderDataCiteForm({
                initialYear: String(new Date().getFullYear()),
                initialResourceType: '1',
                initialTitles: [{ title: 'Embargo Dataset', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableDatacenters,
                initialDatacenterId: 1,
                initialAccessLevel: 'embargoed',
            });
            await ensureDatesOpen(user);
            await user.click(screen.getByRole('button', { name: 'Add Date' }));
            expect(screen.getByRole('combobox', { name: 'Date Type' })).toHaveTextContent('Available');

            const dateInput = screen.getByRole('textbox', { name: 'Date' });
            await user.type(dateInput, `12.10.${futureYear}`);
            await user.tab();
            expect(dateInput).toHaveValue(`12.10.${futureYear}`);
            expect(dateInput).not.toHaveAttribute('aria-invalid', 'true');
            expect(screen.queryByText('Date cannot be in the future.')).not.toBeInTheDocument();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);
            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            const mockPost = axios.post as ReturnType<typeof vi.fn>;
            await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/editor/resources', expect.any(Object), expect.any(Object)));
            expect(mockPost.mock.calls.find(([url]) => url === '/editor/resources')?.[1]).toMatchObject({
                accessLevel: 'embargoed',
                dates: [{ dateType: 'available', dateMode: 'single', startDate: futureIso, endDate: null }],
            });
        });

        it('chooses a future Available day from the editor calendar with seeded slugs', async () => {
            vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('en-US');
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const futureYear = new Date().getFullYear() + 2;
            await renderDataCiteForm({
                initialAccessLevel: 'embargoed',
                initialDates: [{ dateType: 'Available', startDate: `${futureYear}-10-12`, endDate: '' }],
            });
            await ensureDatesOpen(user);

            await user.click(screen.getByRole('button', { name: 'Choose date' }));
            const dayLabel = new Date(futureYear, 9, 13).toLocaleDateString();
            const dayButton = document.querySelector<HTMLButtonElement>(`button[data-day="${dayLabel}"]`);
            expect(dayButton).toBeTruthy();
            expect(dayButton).toBeEnabled();
            await user.click(dayButton!);

            expect(screen.getByRole('textbox', { name: 'Date' })).toHaveValue(`${futureYear}-10-13`);
        });

        it('automatically selects Embargoed access for a future Available date', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const futureYear = new Date().getFullYear() + 2;
            await renderDataCiteForm({
                initialYear: String(new Date().getFullYear()),
                initialResourceType: '1',
                initialTitles: [{ title: 'Open Dataset', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableDatacenters,
                initialDatacenterId: 1,
                initialAccessLevel: 'open',
                initialDates: [{ dateType: 'Available', startDate: `${futureYear}-10-12`, endDate: '' }],
            });
            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);
            await user.click(screen.getByRole('button', { name: /^validate$/i }));

            expect(axios.post).toHaveBeenCalledWith('/editor/resources', expect.objectContaining({ accessLevel: 'embargoed' }), expect.anything());
            expect(screen.queryByText('A future Available date requires Embargoed access.')).not.toBeInTheDocument();
            expect(screen.getByRole('combobox', { name: /Access Level/i })).toHaveTextContent('Embargoed access');
        });

        it('rejects a future Created date with seeded slugs', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const futureYear = new Date().getFullYear() + 2;
            await renderDataCiteForm({
                initialTitles: [{ title: 'Future Created Dataset', titleType: 'main-title' }],
                initialDates: [{ dateType: 'Created', startDate: `${futureYear}-10-12`, endDate: '' }],
            });
            await ensureDatesOpen(user);
            await user.click(screen.getByTestId('save-draft-button'));

            expect(axios.post).not.toHaveBeenCalled();
            expect(screen.getAllByText(/Date cannot be in the future/).length).toBeGreaterThan(0);
        });

        it.each(['Available', 'available'])('loads and saves an existing %s date type', { timeout: 60000 }, async (dateType) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const futureYear = new Date().getFullYear() + 2;
            const futureIso = `${futureYear}-10-12`;
            await renderDataCiteForm({
                initialTitles: [{ title: 'Existing Embargo Dataset', titleType: 'main-title' }],
                initialAccessLevel: 'embargoed',
                initialDates: [{ dateType, startDate: futureIso, endDate: '' }],
            });
            await ensureDatesOpen(user);
            expect(screen.getByRole('combobox', { name: 'Date Type' })).toHaveTextContent('Available');
            expect(screen.getByRole('textbox', { name: 'Date' })).toHaveValue(futureIso);

            await user.click(screen.getByTestId('save-draft-button'));
            const mockPost = axios.post as ReturnType<typeof vi.fn>;
            await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/editor/resources/draft', expect.any(Object), expect.any(Object)));
            expect(mockPost.mock.calls.find(([url]) => url === '/editor/resources/draft')?.[1].dates).toMatchObject([
                { dateType: 'available', startDate: futureIso },
            ]);
        });

        it.each([
            ['Save Draft', '/editor/resources/draft'],
            ['Validate', '/editor/resources'],
        ])('saves the remaining period after removing the first date with %s', async (action, endpoint) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const period = {
                dateType: 'collected',
                dateMode: 'range',
                startDate: '2015-06-01T08:30:00+02:00',
                endDate: '2017-08-12T13:45:00Z',
                dateInformation: 'Second survey',
            } as const;
            await renderDataCiteForm({
                ...savedResource,
                initialDates: [{ dateType: 'collected', startDate: '2001', endDate: '' }, period],
            });
            await ensureDatesOpen(user);
            expect(dateRow(2).queryByText('Start Date', { selector: 'label' })).not.toBeInTheDocument();
            await user.click(dateRow(1).getByRole('button', { name: 'Remove date' }));

            expect(screen.getAllByRole('group', { name: /^Date entry / })).toHaveLength(1);
            const remaining = dateRow(1);
            const start = remaining.getByRole('textbox', { name: 'Start Date' });
            expect(remaining.getByText('Start Date', { selector: 'label' })).toHaveAttribute('for', start.id);
            expect(start).toHaveValue('2015-06-01');
            expect(remaining.getByRole('textbox', { name: 'End Date' })).toHaveValue('2017-08-12');
            expect(remaining.getByRole('combobox', { name: 'Date Type' })).toHaveTextContent('Collected');
            fireEvent.change(remaining.getByLabelText('Start Time (optional)'), { target: { value: '09:15:30' } });
            fireEvent.change(remaining.getByLabelText('End Time (optional)'), { target: { value: '14:10:45' } });
            await user.click(screen.getByRole('button', { name: action }));
            const updatedPeriod = { ...period, startDate: '2015-06-01T09:15:30+02:00', endDate: '2017-08-12T14:10:45Z' };
            await waitFor(() =>
                expect(axios.post).toHaveBeenCalledWith(endpoint, expect.objectContaining({ dates: [updatedPeriod] }), expect.anything()),
            );
        });

        it('requires a replacement Available date to validate an embargo after removing its only date', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                ...savedResource,
                initialAccessLevel: 'embargoed',
                initialDates: [{ dateType: 'Available', startDate: '2099-01-01', endDate: '' }],
            });
            await ensureDatesOpen(user);
            await user.click(dateRow(1).getByRole('button', { name: 'Remove date' }));
            await user.click(screen.getByRole('button', { name: 'Validate' }));
            expect(screen.getAllByText('Embargoed access requires exactly one day-precision Available date.').length).toBeGreaterThan(0);
            expect(axios.post).not.toHaveBeenCalledWith('/editor/resources', expect.anything(), expect.anything());
            await user.click(screen.getByRole('button', { name: 'Save Draft' }));
            await waitFor(() =>
                expect(axios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ accessLevel: 'embargoed', dates: [] }),
                    expect.anything(),
                ),
            );
        });

        it('can discard an incomplete period while adding another date is disabled', async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await renderDataCiteForm({
                initialDates: [{ dateType: 'Collected', dateMode: 'range', startDate: '2015', endDate: '' }],
            });
            await ensureDatesOpen(user);
            expect(screen.getByRole('button', { name: 'Add Date' })).toBeDisabled();
            await user.click(dateRow(1).getByRole('button', { name: 'Remove date' }));
            const emptyState = screen.getByRole('status', { name: 'No dates added' });
            await user.click(within(emptyState).getByRole('button', { name: 'Add Date' }));
            expect(dateRow(1).getByRole('textbox', { name: 'Date' })).toHaveValue('');
            expect(screen.getByRole('button', { name: 'Add Date' })).toBeDisabled();
        });

        it('allows a date type to be used more than once', async () => {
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
                    initialDates={[{ dateType: 'available', startDate: '2024-01-15', endDate: '' }]}
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const addButton = screen.getByRole('button', { name: 'Add Date' });
            await user.click(addButton);

            const dateTypeTriggers = screen.getAllByRole('combobox').filter((el) => el.getAttribute('id')?.includes('dateType'));
            await user.click(dateTypeTriggers[1]);

            const availableOption = screen.getByRole('option', { name: 'Available' });
            expect(availableOption).toBeInTheDocument();
            await user.click(availableOption);
            expect(dateTypeTriggers[0]).toHaveTextContent('Available');
            expect(dateTypeTriggers[1]).toHaveTextContent('Available');

            await user.click(dateTypeTriggers[1]);
            const acceptedOption = screen.queryByRole('option', { name: 'Accepted' });
            const issuedOption = screen.queryByRole('option', { name: 'Issued' });
            const createdOption = screen.queryByRole('option', { name: 'Created' });
            const updatedOption = screen.queryByRole('option', { name: 'Updated' });
            const coverageOption = screen.queryByRole('option', { name: 'Coverage' });
            expect(acceptedOption).not.toBeInTheDocument();
            expect(issuedOption).not.toBeInTheDocument();
            expect(createdOption).toBeInTheDocument();
            expect(updatedOption).not.toBeInTheDocument();
            expect(coverageOption).not.toBeInTheDocument();
        });

        it('displays description for selected date type', async () => {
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
                    initialDates={[{ dateType: 'available', startDate: '', endDate: '' }]}
                />,
            );

            const description = screen.getByText(/The date the resource is made publicly available/);
            expect(description).toBeInTheDocument();
        });

        it('shows period mode only after selecting it for supported date types', async () => {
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
                    initialDates={[{ dateType: 'created', startDate: '', endDate: '' }]}
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            expect(screen.getByRole('radiogroup', { name: /date mode/i })).toBeInTheDocument();
            expect(screen.getByText('Single date')).toBeInTheDocument();
            expect(screen.getByText('Period')).toBeInTheDocument();

            let datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes).toHaveLength(1);

            await user.click(screen.getByText('Period'));

            datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes).toHaveLength(2);
        });

        it('clears endDate when switching from "valid" to another date type', async () => {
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
                    initialDates={[{ dateType: 'valid', startDate: '2024-01-01', endDate: '2024-12-31' }]}
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Initially, the valid period shows both dates.
            let datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes).toHaveLength(2);
            expect(datePickerComboboxes[0]).toHaveValue('2024-01-01');
            expect(datePickerComboboxes[1]).toHaveValue('2024-12-31');

            // Open the date type selector and change to "available" (a single-date-only type).
            const dateTypeTrigger = screen.getAllByRole('combobox').find((el) => el.getAttribute('id')?.includes('dateType'));
            expect(dateTypeTrigger).toBeDefined();
            if (dateTypeTrigger) {
                await user.click(dateTypeTrigger);
                const availableOption = screen.getByRole('option', { name: /Available/ });
                await user.click(availableOption);
            }

            // After changing to "available", should only have 1 date picker
            datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes).toHaveLength(1);
            // startDate should be preserved
            expect(datePickerComboboxes[0]).toHaveValue('2024-01-01');
        });

        it('hydrates space-separated datetime values into date, time, and timezone controls', async () => {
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
                    initialDates={[{ dateType: 'available', startDate: '2024-01-15 09:35:20Z', endDate: '' }]}
                />,
            );

            const allComboboxes = screen.getAllByRole('combobox');
            const datePickerComboboxes = getEditorDateInputs();
            const timeInput = screen.getByLabelText('Time (optional)') as HTMLInputElement;
            const timezoneTrigger = allComboboxes.find((el) => el.getAttribute('id')?.includes('startTimezone'));

            expect(datePickerComboboxes).toHaveLength(1);
            expect(datePickerComboboxes[0]).toHaveValue('2024-01-15');
            expect(timeInput).toHaveValue('09:35:20');
            expect(timezoneTrigger).toHaveTextContent('UTC');
        });

        it('filters out accepted, issued, updated, and coverage dates from initialDates', async () => {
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
                    initialDates={[
                        { dateType: 'accepted', startDate: '2024-01-10', endDate: '' },
                        { dateType: 'issued', startDate: '2024-02-10', endDate: '' },
                        { dateType: 'updated', startDate: '2024-06-15', endDate: '' },
                        { dateType: 'coverage', startDate: '2024-03-01', endDate: '2024-03-31' },
                        { dateType: 'created', startDate: '2024-01-01', endDate: '' },
                    ]}
                />,
            );

            // Only 'created' should be shown; Accepted/Issued/Updated are system-managed and Coverage is edited elsewhere.
            // Editor dates use text inputs.
            const datePickerComboboxes = getEditorDateInputs();
            expect(datePickerComboboxes).toHaveLength(1);
            expect(datePickerComboboxes[0]).toHaveValue('2024-01-01');
        });
    });

    describe('MSL Vocabulary Notification', () => {
        beforeEach(() => {
            // Clear all mocks before each test
            vi.clearAllMocks();
        });

        it('should show toast notification when MSL trigger keyword is added', async () => {
            const { toast } = await import('sonner');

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
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Open Free Keywords section
            await ensureFreeKeywordsOpen(user);

            // Find the free keywords input
            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            // Add EPOS keyword
            await act(async () => {
                tagify.addTags(['EPOS'], true, false);
            });

            // Wait for toast notification
            await waitFor(() => {
                expect(toast.info).toHaveBeenCalledWith(
                    'MSL Vocabulary Available',
                    expect.objectContaining({
                        description: expect.stringContaining('EPOS/MSL keywords detected'),
                    }),
                );
            });
        });

        it('should not unlock the section for the old free-keyword alias MSL', async () => {
            const { toast } = await import('sonner');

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
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Open Free Keywords section
            await ensureFreeKeywordsOpen(user);

            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            // Add MSL keyword
            await act(async () => {
                tagify.addTags(['MSL'], true, false);
            });

            await waitFor(() => {
                expect(toast.info).not.toHaveBeenCalled();
                expect(screen.queryByText(/Originating Multi-Scale Laboratories/i)).not.toBeInTheDocument();
            });
        });

        it('should NOT show toast notification when initial data contains MSL keywords', async () => {
            const { toast } = await import('sonner');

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
                    initialFreeKeywords={['EPOS', 'test keyword']}
                />,
            );

            // Wait a bit to ensure any potential toast would have been called
            await waitFor(
                () => {
                    expect(toast.info).not.toHaveBeenCalled();
                },
                { timeout: 1000 },
            );
        });

        it('should NOT show toast notification when MSL keyword from old dataset', async () => {
            const { toast } = await import('sonner');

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
                    initialFreeKeywords={['Multi-Scale Laboratories', 'research']}
                />,
            );

            // Wait a bit to ensure any potential toast would have been called
            await waitFor(
                () => {
                    expect(toast.info).not.toHaveBeenCalled();
                },
                { timeout: 1000 },
            );
        });

        it('should show MSL Laboratories section when EPOS keyword is added', async () => {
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
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Initially, MSL section should not exist
            expect(screen.queryByText(/Originating Multi-Scale Laboratories/i)).not.toBeInTheDocument();

            // Open Free Keywords section - use getAllByRole and filter for accordion trigger
            const freeKeywordsTriggers = screen.getAllByRole('button', { name: /Free Keywords/i });
            const freeKeywordsTrigger = freeKeywordsTriggers.find((btn) => btn.getAttribute('data-slot') === 'accordion-trigger');
            if (freeKeywordsTrigger && freeKeywordsTrigger.getAttribute('aria-expanded') === 'false') {
                await user.click(freeKeywordsTrigger);
            }

            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            // Add EPOS keyword
            await act(async () => {
                tagify.addTags(['EPOS'], true, false);
            });

            // MSL section should now appear - use getAllByText as text appears in multiple elements
            await waitFor(() => {
                const matches = screen.getAllByText(/Originating Multi-Scale Laboratories/i);
                expect(matches.length).toBeGreaterThan(0);
            });
        });

        it('accepts exact free keywords after trimming and case normalization', async () => {
            const { toast } = await import('sonner');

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
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await ensureFreeKeywordsOpen(user);
            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;
            const tagify = getTagifyInstance(freeKeywordsInput);

            await act(async () => {
                tagify.addTags(['  ePoS  '], true, false);
            });

            await waitFor(() => {
                expect(screen.getAllByText(/Originating Multi-Scale Laboratories/i).length).toBeGreaterThan(0);
            });
            expect(toast.info).toHaveBeenCalledTimes(1);
        });

        it.each(['depositional', 'MSL', 'Multi Scale Laboratories', 'EPOS dataset'])(
            'does not unlock laboratories for the non-exact free keyword %s',
            async (keyword) => {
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
                        initialFreeKeywords={[keyword]}
                    />,
                );

                await waitFor(() => {
                    expect(screen.queryByText(/Originating Multi-Scale Laboratories/i)).not.toBeInTheDocument();
                });
            },
        );

        it('keeps an existing laboratory visible without a trigger and while the vocabulary is disabled', async () => {
            global.fetch = vi.fn((input: RequestInfo | URL) => {
                const url = input.toString();
                if (url.includes('/api/v1/vocabularies/thesauri-availability')) {
                    return Promise.resolve(
                        createJsonResponse({
                            ...thesauriAvailabilityResponse,
                            msl_laboratories: { available: false },
                        }),
                    );
                }

                return createDefaultFetchResponse(url);
            });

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
                    initialMslLaboratories={[
                        {
                            identifier: 'historic-lab',
                            name: 'Historic Laboratory',
                            affiliation_name: 'Historic Institution',
                            affiliation_ror: null,
                        },
                    ]}
                />,
            );

            await waitFor(() => {
                expect(screen.getByText('Historic Laboratory')).toBeInTheDocument();
            });
            expect(screen.getByText('Laboratory vocabulary unavailable')).toBeInTheDocument();
            expect(screen.queryByText('Add Laboratory')).not.toBeInTheDocument();
        });

        it('treats an empty triggered laboratory section as optional and has no artificial maximum', async () => {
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
                    initialFreeKeywords={['EPOS']}
                />,
            );

            await waitFor(() => {
                const trigger = getAccordionTrigger(/Originating Multi-Scale Laboratories/i);
                expect(within(trigger).getByLabelText('Optional section')).toBeInTheDocument();
                expect(within(trigger).queryByText(/\/ 20/)).not.toBeInTheDocument();
            });
        });

        it('should show MSL tab in Controlled Vocabularies when triggered', async () => {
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
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Open Controlled Vocabularies section
            await ensureControlledVocabulariesOpen(user);

            // Initially, MSL Vocabulary tab should not exist
            await waitFor(() => {
                expect(screen.queryByRole('tab', { name: /MSL Vocabulary/i })).not.toBeInTheDocument();
            });

            // Open Free Keywords section and add EPOS keyword
            await ensureFreeKeywordsOpen(user);

            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            await act(async () => {
                tagify.addTags(['EPOS'], true, false);
            });

            // MSL Vocabulary tab should now appear
            await waitFor(() => {
                expect(screen.getByRole('tab', { name: /MSL Vocabulary/i })).toBeInTheDocument();
            });
        });

        it('should show MSL tab when initial controlled MSL keywords exist', async () => {
            const { toast } = await import('sonner');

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
                    initialGcmdKeywords={[
                        {
                            id: 'https://epos-msl.uu.nl/voc/keyword/deformation',
                            text: 'Deformation',
                            path: 'Rock and Melt Physics > Deformation',
                            language: 'en',
                            scheme: 'EPOS MSL vocabulary',
                            schemeURI: 'https://epos-msl.uu.nl/voc',
                        },
                    ]}
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await ensureControlledVocabulariesOpen(user);

            await waitFor(() => {
                expect(screen.getByRole('tab', { name: /MSL Vocabulary/i })).toBeInTheDocument();
            });

            expect(screen.getByText('Rock and Melt Physics > Deformation')).toBeInTheDocument();
            expect(screen.getAllByText(/Originating Multi-Scale Laboratories/i).length).toBeGreaterThan(0);
            expect(toast.info).not.toHaveBeenCalled();
        });

        it('should only notify once when multiple MSL keywords are added', async () => {
            const { toast } = await import('sonner');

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
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Open Free Keywords section
            await ensureFreeKeywordsOpen(user);

            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            // Add first MSL keyword
            await act(async () => {
                tagify.addTags(['EPOS'], true, false);
            });

            await waitFor(() => {
                expect(toast.info).toHaveBeenCalledTimes(1);
            });

            // Add second MSL keyword
            await act(async () => {
                tagify.addTags(['MSL'], true, false);
            });

            // Toast should still only have been called once
            await waitFor(() => {
                expect(toast.info).toHaveBeenCalledTimes(1);
            });
        });

        it('should hide MSL section when all MSL keywords are removed', async () => {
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
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Open Free Keywords section
            await ensureFreeKeywordsOpen(user);

            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;

            await waitFor(() => {
                expect(freeKeywordsInput.tagify).toBeTruthy();
            });

            const tagify = getTagifyInstance(freeKeywordsInput);

            // Add EPOS keyword
            await act(async () => {
                tagify.addTags(['EPOS'], true, false);
            });

            // MSL section should appear - use getAllByText as text appears in multiple elements
            await waitFor(() => {
                const matches = screen.getAllByText(/Originating Multi-Scale Laboratories/i);
                expect(matches.length).toBeGreaterThan(0);
            });

            // Remove all keywords
            await act(async () => {
                // oxlint-disable-next-line typescript/no-explicit-any
                (tagify as any).removeAllTags();
            });

            // MSL section should disappear
            await waitFor(() => {
                expect(screen.queryByText(/Originating Multi-Scale Laboratories/i)).not.toBeInTheDocument();
            });
        });

        it('does not remove or hide an existing selection when its trigger is removed', async () => {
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
                    initialFreeKeywords={['EPOS']}
                    initialMslLaboratories={[
                        {
                            identifier: 'historic-lab',
                            name: 'Historic Laboratory',
                            affiliation_name: 'Historic Institution',
                            affiliation_ror: null,
                        },
                    ]}
                />,
            );
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await ensureFreeKeywordsOpen(user);
            const freeKeywordsInput = (await screen.findByTestId('free-keywords-input')) as TagifyEnabledInput;
            const tagify = getTagifyInstance(freeKeywordsInput);

            await act(async () => {
                // oxlint-disable-next-line typescript/no-explicit-any
                (tagify as any).removeAllTags();
            });

            await waitFor(() => {
                expect(screen.getByText('Historic Laboratory')).toBeInTheDocument();
                expect(screen.getAllByText(/Originating Multi-Scale Laboratories/i).length).toBeGreaterThan(0);
            });
        });
    });

    describe('Landing page preview (Issue #968)', () => {
        it('renders the preview button and enables it after a Main Title is entered', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await renderDataCiteForm();

            const previewButton = screen.getByTestId('show-lp-preview-button');
            expect(previewButton).toBeDisabled();

            await user.type(screen.getByRole('textbox', { name: /Title/ }), 'Preview Dataset');

            expect(previewButton).toBeEnabled();
        });

        it('shows guided date validation feedback when landing page preview is clicked with invalid dates', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Invalid Preview Date Dataset', titleType: 'main-title' }],
                initialDates: [{ dateType: 'created', dateMode: 'single', startDate: '2999-01-01', endDate: '' }],
            });

            const previewButton = screen.getByTestId('show-lp-preview-button');
            expect(previewButton).toBeEnabled();

            await user.click(previewButton);

            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(openSpy).not.toHaveBeenCalled();
            expect(await screen.findByText('Please resolve the date validation issues before opening the landing page preview.')).toBeInTheDocument();
        });

        it('saves the current editor state as a draft and opens an existing draft landing page preview URL', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { documentWrite, previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'Preview Dataset', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 7,
                    is_published: false,
                    status: 'draft',
                    public_url: 'https://example.test/draft-without-token',
                    preview_url: 'https://example.test/draft-preview?preview=token',
                    external_url: null,
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
            expect(documentWrite).toHaveBeenCalledWith(expect.stringContaining('name="referrer"'));
            expect(documentWrite).toHaveBeenCalledWith(expect.stringContaining('content="no-referrer"'));
            expect(previewWindow.opener).toBeNull();
            await waitFor(() => {
                expect(mockedAxios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({ resourceId: 42, intent: 'landing-page-preview' }),
                    expect.objectContaining({ headers: expect.objectContaining({ Accept: 'application/json' }) }),
                );
            });
            await waitFor(() => {
                expect(previewWindow.location.href).toBe('https://example.test/draft-preview?preview=token');
            });
            expect(openSpy).toHaveBeenCalledTimes(1);
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('opens a public embargo landing page without entering the draft workflow', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 43 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '43',
                initialPublicStatus: 'embargo',
                initialAccessLevel: 'embargoed',
                initialDates: [{ dateType: 'available', dateMode: 'single', startDate: '2099-01-01', endDate: '' }],
                initialTitles: [{ title: 'Published Dataset', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 8,
                    is_published: true,
                    status: 'published',
                    public_url: 'https://example.test/published-resource',
                    preview_url: 'https://example.test/published-resource?preview=token',
                    external_url: null,
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('https://example.test/published-resource', '_blank', 'noopener,noreferrer');
            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(screen.queryByTestId('save-draft-button')).not.toBeInTheDocument();
            expect(openSpy).toHaveBeenCalledTimes(1);
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('shows a toast when the browser blocks the landing page tab', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
            const { toast } = await import('sonner');
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 43 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '43',
                initialTitles: [{ title: 'Blocked Popup Dataset', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 8,
                    is_published: true,
                    status: 'published',
                    public_url: 'https://example.test/published-resource',
                    preview_url: 'https://example.test/published-resource?preview=token',
                    external_url: null,
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('https://example.test/published-resource', '_blank', 'noopener,noreferrer');
            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(toast.error).toHaveBeenCalledWith('Your browser blocked the landing page tab. Please allow pop-ups for ERNIE and try again.');
        });

        it('opens the setup landing page modal after draft saving when no landing page exists', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 99 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                resourceTypes: [
                    { id: 1, name: 'Dataset' },
                    { id: 2, name: 'PhysicalObject' },
                ],
                initialResourceType: '2',
                initialTitles: [{ title: 'Sample Preview', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(await screen.findByTestId('setup-landing-page-modal')).toBeInTheDocument();
            const calls = mockSetupLandingPageModal.mock.calls;
            const modalProps = calls[calls.length - 1][0];

            expect(modalProps.resource).toEqual(
                expect.objectContaining({
                    id: 99,
                    title: 'Sample Preview',
                    resourcetypegeneral: 'PhysicalObject',
                }),
            );
            expect(modalProps.openPreviewOnSuccess).toBe(true);
            expect(modalProps.context).toBe('editor-preview');
            expect(window.location.search).toBe('?resourceId=99');
            expect(mockRouterReplace).toHaveBeenCalledWith(expect.objectContaining({ url: '/editor?resourceId=99' }));
            expect(openSpy).not.toHaveBeenCalled();
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('closes the setup landing page modal from the editor flow', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 98 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Close Setup Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));
            expect(await screen.findByTestId('setup-landing-page-modal')).toBeInTheDocument();

            const calls = mockSetupLandingPageModal.mock.calls;
            const modalProps = calls[calls.length - 1][0];

            await act(async () => {
                modalProps.onClose();
            });

            await waitFor(() => {
                expect(screen.queryByTestId('setup-landing-page-modal')).not.toBeInTheDocument();
            });
        });

        it('opens the new landing page preview in the tab preopened by setup save', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 100 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'New LP Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));
            expect(await screen.findByTestId('setup-landing-page-modal')).toBeInTheDocument();

            const calls = mockSetupLandingPageModal.mock.calls;
            const modalProps = calls[calls.length - 1][0];

            await act(async () => {
                modalProps.onSuccess(
                    {
                        id: 15,
                        resource_id: 100,
                        template: 'default_gfz',
                        status: 'draft',
                        public_url: 'https://example.test/draft-new-lp',
                        preview_url: 'https://example.test/draft-new-lp?preview=token',
                        external_url: null,
                        view_count: 0,
                        created_at: '2026-07-03T00:00:00Z',
                        updated_at: '2026-07-03T00:00:00Z',
                    },
                    previewWindow,
                );
            });

            expect(openSpy).not.toHaveBeenCalled();
            expect(previewWindow.location.href).toBe('https://example.test/draft-new-lp?preview=token');
        });

        it.each([false, true])(
            'locks a curator DOI immediately when setup publishes the resource (tombstone: %s)',
            { timeout: 30000 },
            async (isTombstone) => {
                const user = userEvent.setup({ pointerEventsCheck: 0 });
                const { previewWindow } = createPreopenedPreviewWindow();
                const mockedAxios = axios as unknown as { post: Mock };
                mockedAxios.post.mockResolvedValue({
                    data: { message: 'Draft saved.', resource: { id: 42, publicStatus: 'review', canEditDoi: true } },
                    status: 200,
                    statusText: 'OK',
                    headers: {},
                    config: {},
                });

                await renderDataCiteForm({
                    initialResourceId: '42',
                    initialDoi: '10.5880/publish-transition.001',
                    initialPublicStatus: 'review',
                    initialTitles: [{ title: 'Publish transition', titleType: 'main-title' }],
                    canEditDoi: true,
                    isUserAdmin: false,
                });

                expect(screen.getByLabelText('DOI')).not.toHaveAttribute('readonly');
                await user.click(screen.getByTestId('show-lp-preview-button'));
                expect(await screen.findByTestId('setup-landing-page-modal')).toBeInTheDocument();

                const modalProps = mockSetupLandingPageModal.mock.lastCall?.[0] as MockSetupLandingPageModalProps;
                await act(async () => {
                    await modalProps.onSuccess?.(
                        {
                            id: 17,
                            resource_id: 42,
                            template: 'default_gfz',
                            is_tombstone: isTombstone,
                            status: 'published',
                            public_url: 'https://example.test/published-transition',
                            preview_url: 'https://example.test/published-transition?preview=token',
                            external_url: null,
                            view_count: 0,
                            created_at: '2026-09-14T00:00:00Z',
                            updated_at: '2026-09-14T00:00:00Z',
                        },
                        previewWindow,
                    );
                });

                expect(screen.getByLabelText('DOI')).toHaveAttribute('readonly');
            },
        );

        it('shows the preparing state while the preview draft save is in progress', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const draftSave = createDeferred<{
                data: { message: string; resource: { id: number } };
                status: number;
                statusText: string;
                headers: Record<string, never>;
                config: Record<string, never>;
            }>();
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockReturnValue(draftSave.promise);

            await renderDataCiteForm({
                initialResourceId: '102',
                initialTitles: [{ title: 'Preparing Preview Dataset', titleType: 'main-title' }],
                initialGcmdKeywords: [
                    {
                        id: 'legacy-preview-keyword',
                        path: 'MSL > Legacy Preview Keyword',
                        text: 'Legacy Preview Keyword',
                        scheme: 'MSL',
                        isLegacy: 'true',
                    },
                ],
                initialLandingPage: {
                    id: 16,
                    is_published: false,
                    status: 'draft',
                    public_url: 'https://example.test/preparing-draft',
                    preview_url: 'https://example.test/preparing-draft?preview=token',
                    external_url: null,
                },
            });

            const previewButton = screen.getByTestId('show-lp-preview-button');
            const saveButton = screen.getByTestId('save-resource-button');

            expect(saveButton).toBeDisabled();
            expect(saveButton.parentElement).toHaveAttribute('tabindex', '0');

            await user.click(previewButton);

            expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
            await waitFor(() => {
                expect(previewButton).toHaveTextContent('Preparing...');
            });
            expect(screen.getByTestId('save-draft-button')).toBeDisabled();
            expect(saveButton).toBeDisabled();
            expect(saveButton.parentElement).not.toHaveAttribute('tabindex');

            await act(async () => {
                draftSave.resolve({
                    data: { message: 'Draft saved.', resource: { id: 102 } },
                    status: 200,
                    statusText: 'OK',
                    headers: {},
                    config: {},
                });
            });

            await waitFor(() => {
                expect(previewWindow.location.href).toBe('https://example.test/preparing-draft?preview=token');
            });
            expect(openSpy).toHaveBeenCalledTimes(1);
        });

        it('opens a published external landing page directly without a draft save', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.' },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '44',
                initialTitles: [{ title: 'External Dataset', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 9,
                    is_published: true,
                    status: 'published',
                    public_url: '   ',
                    preview_url: null,
                    external_url: '  https://external.example.org/dataset  ',
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('https://external.example.org/dataset', '_blank', 'noopener,noreferrer');
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it('shows an error instead of opening a draft landing page without a preview URL', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { close, previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const { toast } = await import('sonner');
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 45 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '45',
                initialTitles: [{ title: 'Draft Without Preview URL', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 10,
                    is_published: false,
                    status: 'draft',
                    public_url: 'https://example.test/draft-without-preview',
                    preview_url: '   ',
                    external_url: null,
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Unable to open landing page preview. The preview URL is missing.');
            });
            expect(close).toHaveBeenCalledTimes(1);
            expect(previewWindow.location.href).toBe('about:blank');
        });

        it('shows an error instead of opening a published landing page without any URL', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { close, previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const { toast } = await import('sonner');
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 46 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialResourceId: '46',
                initialTitles: [{ title: 'Published Without URL', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 11,
                    is_published: true,
                    status: 'published',
                    public_url: '   ',
                    preview_url: null,
                    external_url: '',
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).not.toHaveBeenCalled();
            await waitFor(() => {
                expect(toast.error).toHaveBeenCalledWith('Unable to open landing page. The public or external URL is missing.');
            });
            expect(close).not.toHaveBeenCalled();
            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(previewWindow.location.href).toBe('about:blank');
        });

        it('closes the preopened landing page tab when preview draft saving fails', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { close, previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockReturnValue(previewWindow);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockRejectedValue({
                isAxiosError: true,
                response: { status: 419, data: {} },
            });

            await renderDataCiteForm({
                initialResourceId: '47',
                initialTitles: [{ title: 'Existing Preview Save Failure', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 12,
                    is_published: false,
                    status: 'draft',
                    public_url: 'https://example.test/save-failure',
                    preview_url: 'https://example.test/save-failure?preview=token',
                    external_url: null,
                },
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(openSpy).toHaveBeenCalledWith('about:blank', '_blank');
            expect(await screen.findByText('Your session has expired. Please refresh the page and try again.')).toBeInTheDocument();
            expect(close).toHaveBeenCalledTimes(1);
            expect(previewWindow.location.href).toBe('about:blank');
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('shows an error when draft saving succeeds without any resource ID', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved without resource.' },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Missing Resource ID Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(await screen.findByText('Unable to open landing page preview because the draft resource ID is missing.')).toBeInTheDocument();
            expect(screen.queryByTestId('setup-landing-page-modal')).not.toBeInTheDocument();
            expect(openSpy).not.toHaveBeenCalled();
        });

        it('keeps the user in the editor when the preview draft save hits an expired session', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockRejectedValue({
                isAxiosError: true,
                response: { status: 419, data: {} },
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Expired Session Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(await screen.findByText('Your session has expired. Please refresh the page and try again.')).toBeInTheDocument();
            expect(mockRouterVisit).not.toHaveBeenCalled();
            expect(mockSetupLandingPageModal).not.toHaveBeenCalledWith(expect.objectContaining({ isOpen: true }));
        });

        it('shows backend messages when preview draft saving fails without field errors', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockRejectedValue({
                isAxiosError: true,
                response: {
                    status: 500,
                    data: { message: 'Preview draft generation is temporarily unavailable.' },
                },
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Backend Message Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(await screen.findByText('Preview draft generation is temporarily unavailable.')).toBeInTheDocument();
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('shows mapped backend validation errors when preview draft saving fails with field errors', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockRejectedValue({
                isAxiosError: true,
                response: {
                    status: 422,
                    data: {
                        message: 'Preview draft validation failed.',
                        errors: {
                            titles: ['A landing page preview title is required.'],
                        },
                    },
                },
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Validation Error Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(await screen.findByText('Preview draft validation failed.')).toBeInTheDocument();
            expect(screen.getByRole('button', { name: /^A landing page preview title is required\.$/i })).toBeInTheDocument();
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('shows a network error when preview draft saving fails without an axios response', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockRejectedValue(new Error('Network Error'));

            await renderDataCiteForm({
                initialTitles: [{ title: 'Network Error Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));

            expect(
                await screen.findByText('A network error prevented saving the draft before opening the landing page preview. Please try again.'),
            ).toBeInTheDocument();
            expect(consoleSpy).toHaveBeenCalledWith('Failed to save draft before opening landing page preview', expect.any(Error));
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('closes the setup modal and preopened tab when setup reports no landing page', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const { close, previewWindow } = createPreopenedPreviewWindow();
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);
            const mockedAxios = axios as unknown as { post: Mock };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 101 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Setup Removed Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('show-lp-preview-button'));
            expect(await screen.findByTestId('setup-landing-page-modal')).toBeInTheDocument();

            const calls = mockSetupLandingPageModal.mock.calls;
            const modalProps = calls[calls.length - 1][0];

            await act(async () => {
                modalProps.onSuccess(null, previewWindow);
            });

            await waitFor(() => {
                expect(screen.queryByTestId('setup-landing-page-modal')).not.toBeInTheDocument();
            });
            expect(openSpy).not.toHaveBeenCalled();
            expect(close).toHaveBeenCalledTimes(1);
            expect(previewWindow.location.href).toBe('about:blank');
        });
    });
    describe('Save Draft (Issue #548)', () => {
        it('disables the draft button when no Main Title is entered', { timeout: 30000 }, async () => {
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
                />,
            );

            const draftButton = screen.getByTestId('save-draft-button');
            expect(draftButton).toBeDisabled();
        });

        it('enables the draft button when a Main Title is entered', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                />,
            );

            const draftButton = screen.getByTestId('save-draft-button');
            expect(draftButton).toBeDisabled();

            // Fill in the Main Title
            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await user.type(mainTitleInput, 'My Draft Dataset');

            expect(draftButton).toBeEnabled();
        });

        it('disables the draft button when Main Title is only whitespace', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                />,
            );

            const draftButton = screen.getByTestId('save-draft-button');
            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await user.type(mainTitleInput, '   ');

            expect(draftButton).toBeDisabled();
        });

        it('sends draft save request to the correct endpoint', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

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
                />,
            );

            // Fill Main Title
            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await user.type(mainTitleInput, 'Draft Dataset');

            // Click Save Draft
            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            await waitFor(() => {
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            });

            const [url, data] = mockedAxios.post.mock.calls[0];
            expect(url).toBe('/editor/resources/draft');
            expect(data.intent).toBe('save-draft');
            expect(data.titles).toEqual([{ title: 'Draft Dataset', titleType: 'main-title', language: null }]);
        });

        it('preserves entry-specific legacy institution roles in the draft payload', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };

            await renderDataCiteForm({
                initialTitles: [{ title: 'Legacy contributor roles', titleType: 'main-title' }],
                initialContributors: [
                    {
                        type: 'institution',
                        institutionName: 'Geological Survey of Estonia',
                        roles: ['Data Collector'],
                    },
                    {
                        type: 'institution',
                        institutionName: 'GFZ Helmholtz-Zentrum für Geoforschung',
                        roles: ['Hosting Institution'],
                    },
                    {
                        type: 'institution',
                        institutionName: 'GEOFON Data Centre',
                        roles: ['Data Manager'],
                    },
                ],
            });

            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => {
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            });

            const payload = mockedAxios.post.mock.calls[0][1];
            expect(payload.contributors).toEqual([
                expect.objectContaining({
                    type: 'institution',
                    institutionName: 'Geological Survey of Estonia',
                    roles: ['Data Collector'],
                }),
                expect.objectContaining({
                    type: 'institution',
                    institutionName: 'GFZ Helmholtz-Zentrum für Geoforschung',
                    roles: ['Hosting Institution'],
                }),
                expect.objectContaining({
                    type: 'institution',
                    institutionName: 'GEOFON Data Centre',
                    roles: ['Data Manager'],
                }),
            ]);
        });

        it('omits an unresolved access level from the draft payload', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
            });

            await renderDataCiteForm({
                initialAccessLevel: '',
                initialTitles: [{ title: 'Unresolved Access Dataset', titleType: 'main-title' }],
            });

            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => {
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            });

            const payload = mockedAxios.post.mock.calls[0][1];
            expect(payload).not.toHaveProperty('accessLevel');
        });

        it('preserves temporal instant semantics in the draft payload', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Coverage Instant Dataset', titleType: 'main-title' }],
                initialSpatialTemporalCoverages: [
                    {
                        id: 'coverage-instant',
                        type: 'point',
                        latMin: '',
                        latMax: '',
                        lonMin: '',
                        lonMax: '',
                        startDate: '2026-05',
                        endDate: '',
                        temporalMode: 'instant',
                        startTime: '',
                        endTime: '',
                        timezone: '',
                        description: '',
                    },
                ],
            });

            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(1));
            expect(mockedAxios.post.mock.calls[0][1].spatialTemporalCoverages[0]).toMatchObject({
                startDate: '2026-05',
                endDate: '',
                temporalMode: 'instant',
            });
        });

        it('shows collection-level datacenter validation errors inline when saving a draft', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };

            mockedAxios.post.mockRejectedValue({
                response: {
                    status: 422,
                    data: {
                        message: 'Draft validation failed.',
                        errors: {
                            datacenters: ['The selected datacenter is invalid.'],
                        },
                    },
                },
                isAxiosError: true,
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Draft Dataset', titleType: 'main-title' }],
                availableDatacenters,
            });

            await user.click(screen.getByTestId('save-draft-button'));

            const datacenterSelect = screen.getByTestId('datacenter-select');
            await waitFor(() => {
                expect(datacenterSelect).toHaveAttribute('aria-invalid', 'true');
                expect(within(datacenterSelect.parentElement!).getByText('The selected datacenter is invalid.')).toBeInTheDocument();
            });
            expect(window.location.pathname + window.location.search).toBe('/editor');
            expect(mockRouterReplace).not.toHaveBeenCalled();
        });

        it('focuses the submitted date row named by a backend error after empty rows are omitted', { timeout: 60000 }, async () => {
            vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
                callback(performance.now());
                return 1;
            });
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockRejectedValue({
                response: {
                    status: 422,
                    data: { errors: { 'dates.0.startDate': ['[Dates] The submitted date is invalid.'] } },
                },
                isAxiosError: true,
            });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Dated Dataset', titleType: 'main-title' }],
                initialDates: [
                    { dateType: 'available', startDate: '', endDate: '' },
                    { dateType: 'available', startDate: '2020-09-24', endDate: '' },
                ],
            });
            await ensureDatesOpen(user);
            const dateInputs = screen.getAllByRole('textbox', { name: 'Date' });
            expect(dateInputs).toHaveLength(2);

            await user.click(screen.getByTestId('save-draft-button'));
            const errorLink = await screen.findByTestId('error-link-dates.0.startDate-0');
            await user.click(errorLink);

            await waitFor(() => expect(dateInputs[1]).toHaveFocus());
            expect(dateInputs[0]).not.toHaveFocus();
        });

        it('blocks draft save when a selected date period is incomplete', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn();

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
                    initialDates={[{ dateType: 'collected', startDate: '2024-01-01', endDate: '' }]}
                />,
            );

            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await user.type(mainTitleInput, 'Draft Dataset');

            await ensureDatesOpen(user);
            await user.click(screen.getByText('Period'));

            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(screen.getAllByText(/End date is required for periods/).length).toBeGreaterThan(0);
        });

        it('uses a generic date validation header when draft save is blocked by invalid single dates', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn();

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
                    initialTitles={[{ title: 'Draft Dataset', titleType: 'main-title' }]}
                    initialDates={[{ dateType: 'created', dateMode: 'single', startDate: '2999-01-01', endDate: '' }]}
                />,
            );

            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(screen.getByText('Please resolve the date validation issues before saving your draft.')).toBeInTheDocument();
            expect(screen.queryByText('Please complete the date period before saving your draft.')).not.toBeInTheDocument();
        });

        it('blocks a reversed timed period and saves it after its end time is corrected', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 200 });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Timed Dataset', titleType: 'main-title' }],
                initialDates: [
                    {
                        dateType: 'collected',
                        dateMode: 'range',
                        startDate: '2020-09-24T16:00:00Z',
                        endDate: '2020-09-24T09:00:00Z',
                    },
                ],
            });
            await ensureDatesOpen(user);

            await user.click(screen.getByTestId('save-draft-button'));
            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(screen.getAllByText('Date 1: End date must be after start date').length).toBeGreaterThan(0);

            fireEvent.change(screen.getByLabelText('End Time (optional)'), { target: { value: '17:00:00' } });
            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(1));
            expect(mockedAxios.post.mock.calls[0][1].dates).toMatchObject([{ startDate: '2020-09-24T16:00:00Z', endDate: '2020-09-24T17:00:00Z' }]);
        });

        it('saves German typed dates as ISO without changing their precision', { timeout: 60000 }, async () => {
            vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('de-DE');
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 200 });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Historic Dataset', titleType: 'main-title' }],
                initialDates: [{ dateType: 'collected', dateMode: 'range', startDate: '2020-06', endDate: '2020-09-24' }],
            });
            await ensureDatesOpen(user);
            const start = screen.getByRole('textbox', { name: 'Start Date' });
            const end = screen.getByRole('textbox', { name: 'End Date' });
            expect(start).toHaveValue('2020-06');
            expect(end).toHaveValue('24.09.2020');

            await user.clear(end);
            await user.type(end, '25.09.2020');
            await user.click(screen.getByTestId('save-draft-button'));

            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(1));
            expect(mockedAxios.post.mock.calls[0][1].dates).toMatchObject([
                { dateType: 'collected', dateMode: 'range', startDate: '2020-06', endDate: '2020-09-25' },
            ]);
        });

        it('clears only the edited endpoint time when a date is committed with reduced precision', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 200 });

            await renderDataCiteForm({
                initialTitles: [{ title: 'Timed Dataset', titleType: 'main-title' }],
                initialDates: [
                    {
                        dateType: 'collected',
                        dateMode: 'range',
                        startDate: '2020-06-15T09:30:00Z',
                        endDate: '2020-06-20T16:45:00+02:00',
                    },
                ],
            });
            await ensureDatesOpen(user);

            const start = screen.getByRole('textbox', { name: 'Start Date' });
            const end = screen.getByRole('textbox', { name: 'End Date' });
            expect(screen.getByLabelText('Start Time (optional)')).toHaveValue('09:30:00');
            expect(screen.getByLabelText('End Time (optional)')).toHaveValue('16:45:00');

            await user.clear(start);
            await user.type(start, '2020');
            await user.tab();

            expect(screen.getByLabelText('Start Time (optional)')).toHaveValue('');
            expect(screen.getByLabelText('End Time (optional)')).toHaveValue('16:45:00');
            expect(screen.getAllByRole('combobox').find((element) => element.id.includes('startTimezone'))).toHaveTextContent('No timezone');

            await user.clear(end);
            await user.type(end, '2020-06');
            await user.tab();

            expect(screen.queryByLabelText('Start Time (optional)')).not.toBeInTheDocument();
            expect(screen.queryByLabelText('End Time (optional)')).not.toBeInTheDocument();

            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(1));
            expect(mockedAxios.post.mock.calls[0][1].dates).toMatchObject([
                { dateType: 'collected', dateMode: 'range', startDate: '2020', endDate: '2020-06' },
            ]);
        });

        it('blocks draft save instead of sending the previous date when typed input is invalid', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn();

            await renderDataCiteForm({
                initialTitles: [{ title: 'Historic Dataset', titleType: 'main-title' }],
                initialDates: [{ dateType: 'available', startDate: '2020-09-24', endDate: '' }],
            });
            await ensureDatesOpen(user);
            const date = screen.getByRole('textbox', { name: 'Date' });
            await user.clear(date);
            await user.type(date, '2020-02-30');
            await user.click(screen.getByTestId('save-draft-button'));

            expect(mockedAxios.post).not.toHaveBeenCalled();
            expect(date).toHaveValue('2020-02-30');
            expect(screen.getByText('Please resolve the date validation issues before saving your draft.')).toBeInTheDocument();
        });

        it('keeps a new draft in the editor and makes its URL reloadable (Issue #1370)', { timeout: 60000 }, async () => {
            window.history.replaceState(window.history.state, '', '/editor?xmlSession=staged-upload');
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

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
                />,
            );

            // Fill Main Title
            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await user.type(mainTitleInput, 'Draft Dataset');

            // Save draft
            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            await waitFor(() => {
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            });

            await waitFor(() => {
                expect(mockRouterReplace).toHaveBeenCalledWith(
                    expect.objectContaining({
                        url: '/editor?resourceId=42',
                        preserveState: true,
                        preserveScroll: true,
                    }),
                );
            });
            const replaceOptions = mockRouterReplace.mock.calls[0][0];
            expect(replaceOptions.props({ titles: [] })).toEqual({
                titles: [],
                resourceId: '42',
                refreshSavedDraftOnRestore: true,
                draftSaveTransition: { fromUrl: '/editor?xmlSession=staged-upload', resourceId: '42' },
            });
            expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
            expect(mainTitleInput).toHaveValue('Draft Dataset');
            expect(mockRouterVisit).not.toHaveBeenCalled();

            const { toast } = await import('sonner');
            expect(toast.success).toHaveBeenCalledWith('Draft saved.');
        });

        it('keeps an existing draft on its resource URL after saving', { timeout: 60000 }, async () => {
            window.history.replaceState(window.history.state, '', '/editor?resourceId=42');
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft updated.', resource: { id: 42 } }, status: 200 });
            await renderDataCiteForm({ initialResourceId: '42', initialTitles: [{ title: 'Existing draft', titleType: 'main-title' }] });

            await userEvent.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Draft updated.'));

            expect(mockedAxios.post.mock.calls[0][1]).toMatchObject({ resourceId: 42, intent: 'save-draft' });
            expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
            expect(screen.getByTestId('main-title-input')).toHaveValue('Existing draft');
            expect(mockRouterReplace).toHaveBeenCalledWith(
                expect.objectContaining({ url: '/editor?resourceId=42', preserveState: true, preserveScroll: true }),
            );
            expect(mockRouterReplace.mock.calls[0][0].props({})).not.toHaveProperty('draftSaveTransition');
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('keeps the resource URL after manual save when autosave created the draft first', { timeout: 60000 }, async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockResolvedValue({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 201 });
            const view = await renderDataCiteForm({ initialTitles: [{ title: 'Autosaved draft', titleType: 'main-title' }] });

            try {
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(mockedAxios.post.mock.calls[0][1].intent).toBe('autosave');
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
                expect(mockRouterReplace).toHaveBeenCalledTimes(1);

                await act(async () => {
                    fireEvent.click(screen.getByTestId('save-draft-button'));
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockedAxios.post.mock.calls[1][1]).toMatchObject({ intent: 'save-draft', resourceId: 42 });
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
                expect(mockRouterReplace).toHaveBeenCalledTimes(2);
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('waits for an in-flight autosave before allowing the first manual draft save', { timeout: 60000 }, async () => {
            vi.useFakeTimers();
            const autosaveResponse = createDeferred<{ data: { resource: { id: number } }; status: number }>();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post
                .mockReturnValueOnce(autosaveResponse.promise)
                .mockResolvedValueOnce({ data: { message: 'Draft saved.', resource: { id: 42 } }, status: 200 });
            const view = await renderDataCiteForm({ initialTitles: [{ title: 'Concurrent draft', titleType: 'main-title' }] });

            try {
                const draftButton = screen.getByTestId('save-draft-button');
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    // Click before React commits the disabled state, too.
                    fireEvent.click(draftButton);
                    await Promise.resolve();
                });

                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(mockedAxios.post.mock.calls[0][1]).toMatchObject({ intent: 'autosave' });
                expect(mockedAxios.post.mock.calls[0][1]).not.toHaveProperty('resourceId');
                expect(draftButton).toBeDisabled();
                fireEvent.click(draftButton);
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);

                await act(async () => {
                    autosaveResponse.resolve({ data: { resource: { id: 42 } }, status: 201 });
                });
                expect(draftButton).toBeEnabled();

                await act(async () => {
                    fireEvent.click(draftButton);
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(2);
                expect(mockedAxios.post.mock.calls[1][1]).toMatchObject({ intent: 'save-draft', resourceId: 42 });
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('does not start autosave while the first manual draft save is in flight', { timeout: 60000 }, async () => {
            vi.useFakeTimers();
            const manualSaveResponse = createDeferred<{ data: { resource: { id: number } }; status: number }>();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post.mockReturnValueOnce(manualSaveResponse.promise);
            const view = await renderDataCiteForm({ initialTitles: [{ title: 'Concurrent draft', titleType: 'main-title' }] });

            try {
                await act(async () => {
                    fireEvent.click(screen.getByTestId('save-draft-button'));
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(mockedAxios.post.mock.calls[0][1]).toMatchObject({ intent: 'save-draft' });
                expect(mockedAxios.post.mock.calls[0][1]).not.toHaveProperty('resourceId');

                await act(async () => {
                    manualSaveResponse.resolve({ data: { resource: { id: 42 } }, status: 201 });
                });
                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=42');
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('updates the autosave signature without showing autosave status after manual draft save', { timeout: 60000 }, async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            const view = await renderDataCiteForm();

            try {
                const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
                await act(async () => {
                    fireEvent.change(mainTitleInput, { target: { value: 'Draft Dataset' } });
                });

                const draftButton = screen.getByTestId('save-draft-button');
                await act(async () => {
                    fireEvent.click(draftButton);
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(screen.queryByTestId('draft-autosave-status')).not.toBeInTheDocument();
                expect(mockRouterReplace).toHaveBeenCalledWith(expect.objectContaining({ url: '/editor?resourceId=42' }));
                expect(mockRouterVisit).not.toHaveBeenCalled();

                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('autosaves changed draft data without redirecting', { timeout: 30000 }, async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft autosaved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            const view = await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'Initial Draft', titleType: 'main-title' }],
                initialRelatedWorks: [
                    { identifier: 'ark:/z', identifier_type: 'ARK', relation_type: 'Cites', citation_label: 'Zulu' },
                    { identifier: 'ark:/a', identifier_type: 'ARK', relation_type: 'References', citation_label: 'Alpha' },
                ],
            });

            try {
                const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
                fireEvent.change(mainTitleInput, { target: { value: 'Changed Draft' } });

                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });

                await act(async () => {
                    await Promise.resolve();
                    await Promise.resolve();
                });

                expect(mockedAxios.post).toHaveBeenCalledTimes(1);
                expect(mockedAxios.post).toHaveBeenCalledWith(
                    '/editor/resources/draft',
                    expect.objectContaining({
                        resourceId: 42,
                        intent: 'autosave',
                        titles: [{ title: 'Changed Draft', titleType: 'main-title', language: null }],
                        relatedIdentifiers: [
                            { identifier: 'ark:/z', identifierType: 'ARK', relationType: 'Cites', citationLabel: 'Zulu' },
                            { identifier: 'ark:/a', identifierType: 'ARK', relationType: 'References', citationLabel: 'Alpha' },
                        ],
                    }),
                    expect.objectContaining({
                        headers: expect.objectContaining({
                            'Content-Type': 'application/json',
                            Accept: 'application/json',
                        }),
                    }),
                );
                expect(mockRouterVisit).not.toHaveBeenCalled();

                const autosaveStatus = screen.getByTestId('draft-autosave-status');
                expect(autosaveStatus.textContent).toMatch(/Draft autosaved/);
                expect(autosaveStatus).toHaveClass('group-focus-within:opacity-100');
                expect(autosaveStatus).not.toHaveClass('focus-within:opacity-100');
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });

        it('does not autosave an unchanged loaded draft', { timeout: 30000 }, async () => {
            vi.useFakeTimers();
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft autosaved.', resource: { id: 42 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            const view = await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'Initial Draft', titleType: 'main-title' }],
                initialRelatedWorks: [
                    { identifier: 'ark:/z', identifier_type: 'ARK', relation_type: 'Cites', citation_label: 'Zulu' },
                    { identifier: 'ark:/a', identifier_type: 'ARK', relation_type: 'References', citation_label: 'Alpha' },
                ],
            });

            try {
                await act(async () => {
                    vi.advanceTimersByTime(60_000);
                    await Promise.resolve();
                });

                expect(mockedAxios.post).not.toHaveBeenCalled();
                expect(screen.queryByTestId('draft-autosave-status')).not.toBeInTheDocument();
            } finally {
                view.unmount();
                vi.useRealTimers();
            }
        });
    });

    describe('Local validation actions (Issues #1162 and #1163)', () => {
        const renderFormWithDefaults = async (overrides = {}) =>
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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'Test Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableDatacenters={availableDatacenters}
                    initialDatacenterId={1}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                    {...overrides}
                />,
            );

        it('does not synchronize with DataCite or redirect after local validation', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: {
                    message: 'Resource saved!',
                    resource: { id: 1 },
                    dataCiteSync: {
                        attempted: true,
                        success: true,
                        errorMessage: null,
                        doi: '10.5880/test.2024.001',
                    },
                },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource saved!'));

            expect(window.location.search).toBe('?resourceId=1');
            expect(mockRouterReplace).toHaveBeenCalledWith(expect.objectContaining({ url: '/editor?resourceId=1' }));
            expect(mockRouterVisit).not.toHaveBeenCalled();
            expect(toast.success).not.toHaveBeenCalledWith('DataCite metadata synchronized', expect.anything());
        });

        it('ignores obsolete DataCite warning fields in a local-save response', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: {
                    message: 'Resource saved!',
                    resource: { id: 1 },
                    dataCiteSync: {
                        attempted: true,
                        success: false,
                        errorMessage: 'API timeout',
                        doi: '10.5880/test.2024.001',
                    },
                },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource saved!'));

            expect(mockRouterVisit).not.toHaveBeenCalled();
            expect(toast.warning).not.toHaveBeenCalledWith('DataCite update failed', expect.anything());
        });

        it('does not show DataCite feedback during local validation', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: {
                    message: 'Resource saved!',
                    resource: { id: 1 },
                    dataCiteSync: {
                        attempted: true,
                        success: true,
                        errorMessage: null,
                        doi: null,
                    },
                },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource saved!'));

            expect(toast.success).not.toHaveBeenCalledWith('DataCite metadata synchronized', expect.anything());
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('stays in the editor after successful validation', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Make router.visit call onError instead of onSuccess
            mockRouterVisit.mockImplementation((_url: string, options?: { onError?: () => void }) => {
                options?.onError?.();
            });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: { message: 'Resource saved!' },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource saved!'));
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('persists the resource ID so a second local validation updates instead of duplicating', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // First save: backend returns resource ID, but navigation fails
            mockRouterVisit.mockImplementation((_url: string, options?: { onError?: () => void }) => {
                options?.onError?.();
            });

            const mockPost = (axios as unknown as { post: ReturnType<typeof vi.fn> }).post;
            mockPost.mockResolvedValue({
                data: { message: 'Resource saved!', resource: { id: 42 } },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(mockPost).toHaveBeenCalledOnce());

            // Reset mocks for second save — navigation succeeds this time
            mockPost.mockClear();
            mockPost.mockResolvedValue({
                data: { message: 'Resource updated!' },
                status: 200,
            });
            mockRouterVisit.mockClear();

            // Second save
            await user.click(saveButton);

            await waitFor(() => {
                expect(mockPost).toHaveBeenCalled();
            });

            // The second save payload should include the resource ID from the first save
            const secondPayload = mockPost.mock.calls[0][1];
            expect(secondPayload.resourceId).toBe(42);
        });

        it('keeps the retained GeoLocation ID on the next draft save after merging a new copy', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const entry = {
                id: 'new-first',
                type: 'point' as const,
                latMin: '52',
                lonMin: '13',
                latMax: '',
                lonMax: '',
                startDate: '',
                endDate: '',
                startTime: '',
                endTime: '',
                timezone: '',
                description: 'GFZ',
            };
            const mockPost = vi.mocked(axios.post);
            mockPost.mockResolvedValue({
                status: 200,
                data: {
                    resource: { id: 99 },
                    geoLocationChanges: {
                        removedCount: 1,
                        idMap: { 'new-first': '21', 'new-copy': '21' },
                        removedIds: ['new-copy'],
                    },
                },
            });
            await renderDataCiteForm({
                initialTitles: [{ title: 'Location draft', titleType: 'main-title' }],
                initialSpatialTemporalCoverages: [entry, { ...entry, id: 'new-copy' }],
            });
            const spatialTrigger = screen.getByRole('button', { name: /^Spatial and Temporal Coverage/ });
            if (spatialTrigger.getAttribute('aria-expanded') !== 'true') await user.click(spatialTrigger);
            await user.click(screen.getByText('Coverage Entry #1'));
            const descriptionField = document.getElementById('description-new-first');
            expect(descriptionField).not.toBeNull();
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(toast.info).toHaveBeenCalledWith('1 identical location entry was merged.'));
            expect(document.getElementById('description-new-first')).toBe(descriptionField);
            mockPost.mockClear();
            mockPost.mockResolvedValue({ status: 200, data: { resource: { id: 99 } } });
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(mockPost).toHaveBeenCalled());
            expect(mockPost.mock.calls[0][1]).toEqual(
                expect.objectContaining({
                    spatialTemporalCoverages: [expect.objectContaining({ id: '21', description: 'GFZ' })],
                }),
            );
        });

        it('uses the saved resource ID on subsequent draft saves without leaving the editor', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            const mockPost = (axios as unknown as { post: ReturnType<typeof vi.fn> }).post;
            mockPost.mockResolvedValue({
                data: { message: 'Draft saved!', resource: { id: 99 } },
                status: 200,
            });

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
                />,
            );

            // Fill title to enable draft save
            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await user.type(mainTitleInput, 'Test Draft Title');

            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            await waitFor(() => {
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=99');
            });
            expect(mockRouterVisit).not.toHaveBeenCalled();

            // Reset mocks for second draft save
            mockPost.mockClear();
            mockPost.mockResolvedValue({
                data: { message: 'Draft updated!' },
                status: 200,
            });
            // Second draft save
            await user.click(draftButton);

            await waitFor(() => {
                expect(mockPost).toHaveBeenCalled();
            });

            // The second draft save payload should include the resource ID from the first save
            const secondPayload = mockPost.mock.calls[0][1];
            expect(secondPayload.resourceId).toBe(99);
            expect(mockRouterReplace).toHaveBeenCalledTimes(2);
        });

        it('does not redirect on client-side validation failure', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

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
                />,
            );

            // Submit without filling required fields
            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            // Should stay on editor — no redirect
            expect(mockRouterVisit).not.toHaveBeenCalled();

            // Validation error should be displayed
            await waitFor(() => {
                expect(screen.getByText('Please complete all required fields before saving.')).toBeInTheDocument();
            });
        });

        it('does not redirect on backend 422 validation error', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockRejectedValue({
                response: {
                    status: 422,
                    data: { message: 'Validation failed', errors: { year: ['Year is required.'] } },
                },
                isAxiosError: true,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            // Should NOT redirect on backend error
            await waitFor(() => {
                expect(screen.getByText('Validation failed')).toBeInTheDocument();
            });
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('does not redirect on network error', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            vi.spyOn(console, 'error').mockImplementation(() => {});

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockRejectedValue(new Error('Network Error'));

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            // Should NOT redirect on network error
            await waitFor(() => {
                expect(screen.getByText('A network error prevented saving the resource. Please try again.')).toBeInTheDocument();
            });
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('does not redirect on CSRF 419 error', { timeout: 60000 }, async () => {
            using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});

            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockRejectedValue({
                response: { status: 419, data: {} },
                isAxiosError: true,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            // Should NOT redirect on CSRF error
            await waitFor(() => {
                expect(screen.getByText('Your session has expired. Please refresh the page and try again.')).toBeInTheDocument();
            });
            expect(mockRouterVisit).not.toHaveBeenCalled();

            expect(diagnostic).toHaveBeenCalledExactlyOnceWith('CSRF token mismatch detected');
        });

        it('uses the local-validation default success message when the backend returns none', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: {},
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Resource is valid and has been saved.'));
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('no success modal is rendered in the DOM', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: { message: 'Saved!' },
                status: 200,
            });

            await renderFormWithDefaults();

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved!'));

            // No success dialog should ever appear
            expect(screen.queryByRole('dialog', { name: /successfully saved resource/i })).not.toBeInTheDocument();
        });
    });

    describe('Editor DataCite actions (Issues #1162 and #1163)', () => {
        beforeEach(() => {
            mockUsePageProps.mockReturnValue({
                auth: { user: { can_register_doi: true } },
                curationAccordionOpenItems: null,
                curationAccordionRevision: null,
            });
        });

        it('does nothing on confirmation cancel, then saves, sets up a landing page, registers, and celebrates', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };

            mockedAxios.post.mockImplementation((url: string) => {
                if (url === '/editor/resources') {
                    return Promise.resolve({
                        data: { message: 'Validated', resource: { id: 42, publicStatus: 'review' } },
                        status: 200,
                    });
                }

                if (url === '/resources/42/publish-doi') {
                    return Promise.resolve({
                        data: {
                            success: true,
                            message: 'DOI registered successfully',
                            doi: '10.83279/example',
                            mode: 'test',
                            updated: false,
                            publishedRecordCounts: { resources: 120, igsns: 5, total: 125 },
                        },
                        status: 200,
                    });
                }

                throw new Error(`Unexpected POST ${url}`);
            });

            await renderDataCiteForm({
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Registration Dataset', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableDatacenters,
                initialDatacenterId: 1,
            });

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            await user.click(screen.getByTestId('datacite-action-button'));
            expect(await screen.findByTestId('editor-datacite-confirmation-dialog')).toBeInTheDocument();
            expect(mockedAxios.post).not.toHaveBeenCalled();

            await user.click(screen.getByRole('button', { name: 'Cancel' }));
            expect(mockedAxios.post).not.toHaveBeenCalled();

            await user.click(screen.getByTestId('datacite-action-button'));
            const confirmButton = await screen.findByTestId('confirm-editor-datacite-action');
            await waitFor(() => expect(confirmButton).toBeEnabled());
            await user.click(confirmButton);

            await waitFor(() => expect(screen.getByTestId('setup-landing-page-modal')).toBeInTheDocument());
            expect(mockedAxios.post).toHaveBeenCalledTimes(1);
            expect(mockedAxios.post.mock.calls[0][0]).toBe('/editor/resources');

            let modalProps = mockSetupLandingPageModal.mock.lastCall?.[0] as MockSetupLandingPageModalProps;
            expect(modalProps.context).toBe('editor-registration');
            act(() => modalProps.onClose?.());
            expect(toast.info).toHaveBeenCalledWith('DataCite registration cancelled. Your validated resource has been saved.');
            expect(mockedAxios.post).toHaveBeenCalledTimes(1);

            await user.click(screen.getByTestId('datacite-action-button'));
            const secondConfirmButton = await screen.findByTestId('confirm-editor-datacite-action');
            await waitFor(() => expect(secondConfirmButton).toBeEnabled());
            await user.click(secondConfirmButton);
            await waitFor(() => expect(screen.getByTestId('setup-landing-page-modal')).toBeInTheDocument());
            expect(mockedAxios.post).toHaveBeenCalledTimes(2);

            modalProps = mockSetupLandingPageModal.mock.lastCall?.[0] as MockSetupLandingPageModalProps;
            await act(async () => {
                await modalProps.onSuccess?.({
                    id: 7,
                    resource_id: 42,
                    template: 'default_gfz',
                    status: 'published',
                    view_count: 0,
                    created_at: '2026-08-25T00:00:00Z',
                    updated_at: '2026-08-25T00:00:00Z',
                    public_url: 'https://example.test/landing-page',
                    preview_url: 'https://example.test/landing-page/preview',
                });
            });

            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(3));
            expect(mockedAxios.post.mock.calls[2]).toEqual([
                '/resources/42/publish-doi',
                { prefix: '10.83279', force: false, confirm_publication: true },
            ]);
            expect(await screen.findByTestId('doi-registration-success-dialog')).toBeInTheDocument();
            expect(screen.getByTestId('published-record-total')).toHaveTextContent('125');
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it.each(['published', 'dead'] as const)('shows only Update Metadata and Show LP for a %s record', async (publicStatus) => {
            await renderDataCiteForm({
                initialDoi: '10.5880/example',
                initialPublicStatus: publicStatus,
                initialTitles: [{ title: 'Published Dataset', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 7,
                    is_published: true,
                    status: 'published',
                    public_url: 'https://example.test/landing-page',
                    preview_url: null,
                    external_url: null,
                },
            });

            expect(screen.getByRole('button', { name: 'Update DataCite metadata' })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Show LP' })).toBeInTheDocument();
            expect(screen.queryByTestId('save-draft-button')).not.toBeInTheDocument();
            expect(screen.queryByTestId('save-resource-button')).not.toBeInTheDocument();
        });

        it('offers local validation on a published resource while URL label updates are pending', async () => {
            const user = userEvent.setup();
            const url = 'https://example.org/catalogue';
            vi.mocked(axios.post).mockResolvedValue({
                data: {
                    occurrences: [
                        {
                            id: 8,
                            resourceId: 7,
                            resourceTitle: 'Earlier record',
                            identifier: url,
                            relationType: 'Cites',
                            label: 'Old',
                            token: 'proof',
                        },
                    ],
                    nextCursor: null,
                },
            });
            await renderDataCiteForm({ initialResourceId: '42', initialPublicStatus: 'published' });
            await ensureRelatedWorkOpen(user);
            const section = within(screen.getByTestId('related-work-section'));
            await user.click(section.getByRole('button', { name: 'Import CSV' }));
            const file = new File([], 'labels.csv', { type: 'text/csv' });
            Object.defineProperty(file, 'text', { value: async () => 'identifier;relation_type;label\n' + url + ';Cites;Replacement' });
            await user.upload(document.getElementById('csv-upload')!, file);

            const dialog = within(await screen.findByRole('dialog', { name: 'Review URL labels' }));
            await user.click(dialog.getByRole('radio', { name: /CSV.*Replacement/ }));
            await user.click(dialog.getByRole('checkbox', { name: /Earlier record/ }));
            await user.click(dialog.getByRole('button', { name: /Import 1/ }));
            expect(screen.getByTestId('save-resource-button')).toBeEnabled();
            expect(screen.queryByTestId('save-draft-button')).not.toBeInTheDocument();

            await user.click(section.getByRole('button', { name: 'Discard pending updates' }));
            expect(screen.queryByTestId('save-resource-button')).not.toBeInTheDocument();
        });

        it.each(['draft', 'curation', 'review'] as const)('offers explicit publication for a preassigned DOI in %s status', async (publicStatus) => {
            await renderDataCiteForm({
                initialDoi: ' 10.5880/legacy-resource ',
                initialPublicStatus: publicStatus,
                initialTitles: [{ title: 'Imported legacy dataset', titleType: 'main-title' }],
            });

            expect(screen.getByRole('button', { name: 'Publish DOI and landing page' })).toBeInTheDocument();
            expect(screen.queryByRole('button', { name: 'Update DataCite metadata' })).not.toBeInTheDocument();
            expect(screen.getByTestId('save-draft-button')).toBeInTheDocument();
            expect(screen.getByTestId('save-resource-button')).toBeInTheDocument();
        });

        it('opens publication confirmation without requiring a prefix for an imported review resource', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/legacy-resource',
                initialPublicStatus: 'review',
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Imported legacy dataset', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableDatacenters,
                initialDatacenterId: 1,
                initialLandingPage: {
                    id: 7,
                    is_published: false,
                    status: 'draft',
                    public_url: 'https://example.test/landing-page',
                    preview_url: 'https://example.test/landing-page/preview',
                    external_url: null,
                },
            });

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);
            await user.click(screen.getByRole('button', { name: 'Publish DOI and landing page' }));

            expect(await screen.findByRole('heading', { name: 'Confirm DOI and landing page publication' })).toBeInTheDocument();
            expect(screen.getByText('Existing DOI')).toBeInTheDocument();
            expect(screen.queryByLabelText(/DOI prefix/)).not.toBeInTheDocument();
            await waitFor(() => expect(screen.getByRole('button', { name: 'Publish DOI and landing page' })).toBeEnabled());
        });

        it.each(['published', 'dead'] as const)('opens a %s landing page without saving invalid editor changes', async (publicStatus) => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const openSpy = vi.spyOn(window, 'open').mockImplementation(() => window);
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };

            await renderDataCiteForm({
                initialResourceId: '42',
                initialDoi: '10.5880/example',
                initialPublicStatus: publicStatus,
                initialTitles: [{ title: '', titleType: 'main-title' }],
                initialLandingPage: {
                    id: 7,
                    is_published: true,
                    status: 'published',
                    public_url: 'https://example.test/landing-page',
                    preview_url: null,
                    external_url: null,
                },
            });

            const showLandingPageButton = screen.getByRole('button', { name: 'Show LP' });
            expect(showLandingPageButton).toBeEnabled();

            await user.click(showLandingPageButton);

            expect(openSpy).toHaveBeenCalledWith('https://example.test/landing-page', '_blank', 'noopener,noreferrer');
            expect(mockedAxios.post).not.toHaveBeenCalled();
        });

        it.each(['success', 'temporary-busy', 'superseded'] as const)(
            'confirms, saves, and updates a published record after %s',
            { timeout: 60000 },
            async (outcome) => {
                using diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});

                const user = userEvent.setup({ pointerEventsCheck: 0 });
                const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
                const busyMessage =
                    outcome === 'superseded'
                        ? 'A newer DOI update superseded this request. Reload the resource before retrying.'
                        : 'Your metadata is saved in ERNIE. DataCite is temporarily busy; the external update has not been confirmed. Please retry shortly.';
                let updateAttempts = 0;

                mockedAxios.post.mockImplementation((url: string) => {
                    if (url === '/editor/resources') {
                        return Promise.resolve({
                            data: {
                                message: 'Validated',
                                resource: { id: 42, publicStatus: 'published' },
                                relatedWorkLabels: [{ id: 11, citation_label: 'Accepted citation', citation_label_hash: 'accepted' }],
                            },
                            status: 200,
                        });
                    }

                    if (url === '/resources/42/update-datacite-metadata') {
                        if (outcome !== 'success' && updateAttempts++ === 0) {
                            return Promise.reject({
                                isAxiosError: true,
                                response: {
                                    status: outcome === 'superseded' ? 409 : 503,
                                    data: {
                                        error: outcome === 'superseded' ? 'doi_update_superseded' : 'datacite_temporarily_busy',
                                        message: busyMessage,
                                    },
                                },
                            });
                        }
                        return Promise.resolve({
                            data: {
                                success: true,
                                message: 'DOI metadata updated successfully',
                                doi: '10.5880/example',
                                mode: 'production',
                                updated: true,
                            },
                            status: 200,
                        });
                    }

                    throw new Error(`Unexpected POST ${url}`);
                });

                await renderDataCiteForm({
                    initialResourceId: '42',
                    initialDoi: '10.5880/example',
                    initialPublicStatus: 'published',
                    initialYear: '2024',
                    initialResourceType: '1',
                    initialTitles: [{ title: 'Published Dataset', titleType: 'main-title' }],
                    initialRelatedWorks: [{ identifier: '10.1234/related', identifier_type: 'DOI', relation_type: 'Cites' }],
                    initialLicenses: ['MIT'],
                    availableDatacenters,
                    initialDatacenterId: 1,
                    initialLandingPage: {
                        id: 7,
                        is_published: true,
                        status: 'published',
                        public_url: 'https://example.test/landing-page',
                        preview_url: null,
                        external_url: null,
                    },
                });

                await fillRequiredAuthor(user);
                await fillRequiredContributor(user);
                await fillRequiredAbstract(user);
                await user.click(screen.getByRole('button', { name: 'Update DataCite metadata' }));
                expect(mockedAxios.post).not.toHaveBeenCalled();

                const confirmButton = await screen.findByTestId('confirm-editor-datacite-action');
                await waitFor(() => expect(confirmButton).toBeEnabled());
                await user.click(confirmButton);

                await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(2));
                expect(mockedAxios.post.mock.calls[0][0]).toBe('/editor/resources');
                expect(mockedAxios.post.mock.calls[1]).toEqual(['/resources/42/update-datacite-metadata', { prefix: '', force: false }]);
                if (outcome !== 'success') {
                    expect(await screen.findByText(busyMessage)).toBeInTheDocument();
                    expect(mockRouterVisit).not.toHaveBeenCalled();
                    expect(screen.getByDisplayValue('Published Dataset')).toBeInTheDocument();
                    await waitFor(() => expect(confirmButton).toBeEnabled());
                    await user.click(confirmButton);
                    await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledTimes(3));
                    expect(mockedAxios.post.mock.calls.filter(([url]) => url === '/editor/resources')).toHaveLength(1);
                }
                expect(mockRouterVisit).toHaveBeenCalledWith('/resources');
                expect(screen.queryByTestId('doi-registration-success-dialog')).not.toBeInTheDocument();
                const unload = new Event('beforeunload', { cancelable: true });
                window.dispatchEvent(unload);
                expect(unload.defaultPrevented).toBe(false);

                expect(diagnostic).toHaveBeenCalledTimes(outcome === 'success' ? 0 : 1);
                if (outcome !== 'success')
                    expect(diagnostic).toHaveBeenCalledWith(
                        'Editor DataCite action failed',
                        expect.objectContaining({
                            isAxiosError: true,
                            response: expect.objectContaining({ status: outcome === 'superseded' ? 409 : 503 }),
                        }),
                    );
            },
        );
    });

    describe('Section-level validation alerts suppressed until submit (Issue #625)', () => {
        const renderForm = async (overrides = {}) =>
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
                    {...overrides}
                />,
            );

        it('does not show author validation alert on initial render', { timeout: 30000 }, async () => {
            await renderForm();

            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await ensureAuthorsOpen(user);

            expect(screen.queryByText('Required fields missing')).not.toBeInTheDocument();
            expect(screen.queryByText('At least one author is required')).not.toBeInTheDocument();
        });

        it('does not show author validation alert after adding an empty author', { timeout: 30000 }, async () => {
            await renderForm();

            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await ensureAuthorsOpen(user);

            const addButton =
                screen.queryByRole('button', { name: /Add [Ff]irst [Aa]uthor/i }) ?? screen.getByRole('button', { name: /Add [Aa]uthor/i });
            await user.click(addButton);

            expect(screen.queryByText('Last name is required', { exact: false })).not.toBeInTheDocument();
        });

        it('shows author validation alert after submit attempt with empty authors', { timeout: 60000 }, async () => {
            await renderForm({
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Test', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableDatacenters,
                initialDatacenterId: 1,
            });

            const user = userEvent.setup({ pointerEventsCheck: 0 });
            const saveButton = screen.getByRole('button', { name: /^validate$/i });

            // Fill abstract so author is the only missing field in that section
            await fillRequiredAbstract(user);
            await fillRequiredContributor(user);

            await user.click(saveButton);

            await ensureAuthorsOpen(user);
            await waitFor(() => {
                expect(screen.getByText('At least one author is required')).toBeInTheDocument();
            });
        });

        it('stays on the editor after successful local validation', { timeout: 60000 }, async () => {
            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: { message: 'Saved!' },
                status: 200,
            });

            await renderForm({
                initialYear: '2024',
                initialResourceType: '1',
                initialTitles: [{ title: 'Test', titleType: 'main-title' }],
                initialLicenses: ['MIT'],
                availableDatacenters,
                initialDatacenterId: 1,
            });

            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved!'));
            expect(mockRouterVisit).not.toHaveBeenCalled();

            // Should NOT show success modal
            expect(screen.queryByRole('dialog', { name: /successfully saved resource/i })).not.toBeInTheDocument();
        });

        it('does not show date validation alert on initial render', { timeout: 30000 }, async () => {
            await renderForm();

            const user = userEvent.setup({ pointerEventsCheck: 0 });
            await ensureDatesOpen(user);

            expect(screen.queryByText('Date validation issues')).not.toBeInTheDocument();
        });

        it('hides date validation alert after successful draft save', { timeout: 60000 }, async () => {
            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            mockedAxios.post = vi.fn().mockResolvedValue({
                data: { message: 'Draft saved.', resource: { id: 99 } },
                status: 200,
                statusText: 'OK',
                headers: {},
                config: {},
            });

            await renderForm();

            const user = userEvent.setup({ pointerEventsCheck: 0 });

            // Fill Main Title to enable draft button
            const mainTitleInput = screen.getByRole('textbox', { name: /Title/ });
            await user.type(mainTitleInput, 'Draft Dataset');

            // Save draft
            const draftButton = screen.getByTestId('save-draft-button');
            await user.click(draftButton);

            await waitFor(() => {
                expect(window.location.pathname + window.location.search).toBe('/editor?resourceId=99');
            });
            expect(screen.getByRole('textbox', { name: /Title/ })).toHaveValue('Draft Dataset');
            expect(mockRouterVisit).not.toHaveBeenCalled();
        });

        it('keeps an empty Related Work card when the section is collapsed and reopened', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await renderForm();

            const relatedWorkTrigger = await ensureRelatedWorkOpen(user);
            await user.click(screen.getByRole('button', { name: 'Add Related Work' }));

            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('');
            expect(screen.getByRole('textbox', { name: /Citation label/i })).toBeInTheDocument();
            expect(screen.getByRole('button', { name: 'Add Related Work' })).toBeDisabled();
            expect(relatedWorkTrigger.textContent).not.toContain('(1)');

            await user.click(relatedWorkTrigger);
            expect(screen.queryByTestId('related-work-0-identifier-input')).not.toBeInTheDocument();

            await user.click(relatedWorkTrigger);
            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('');
            expect(screen.getByRole('textbox', { name: /Citation label/i })).toBeInTheDocument();
        });

        it('keeps Related Work card values when the section is collapsed and reopened', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await renderForm();

            const relatedWorkTrigger = await ensureRelatedWorkOpen(user);
            await user.click(screen.getByRole('button', { name: 'Add Related Work' }));
            await user.type(screen.getByTestId('related-work-0-identifier-input'), 'ark:12148/btv1b8449691v/f29');
            await user.type(screen.getByRole('textbox', { name: /Citation label/i }), 'Curated related work');

            await waitFor(() => expect(relatedWorkTrigger).toHaveTextContent('(1)'));
            await user.click(relatedWorkTrigger);
            await user.click(relatedWorkTrigger);

            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:12148/btv1b8449691v/f29');
            expect(screen.getByRole('textbox', { name: /Citation label/i })).toHaveValue('Curated related work');
        });

        it(
            'preserves canonical Related Work payload order after editing, collapsing, saving and deleting sorted cards',
            { timeout: 60000 },
            async () => {
                const user = userEvent.setup({ pointerEventsCheck: 0 });
                const post = vi.mocked(axios.post).mockResolvedValue({ data: { resource: { id: 42 }, message: 'Draft saved.' }, status: 200 });
                await renderDataCiteForm({
                    initialResourceId: '42',
                    initialTitles: [{ title: 'Sorted related works', titleType: 'main-title' }],
                    initialRelatedWorks: [
                        {
                            id: 30,
                            identifier: 'ark:/z',
                            identifier_type: 'ARK',
                            relation_type: 'Cites',
                            citation_label: 'Zulu',
                            source: 'relation_suggestion_assistant',
                        },
                        { id: 10, identifier: 'ark:/a', identifier_type: 'ARK', relation_type: 'References', citation_label: 'Alpha' },
                        { id: 20, identifier: 'ark:/b', identifier_type: 'ARK', relation_type: 'Documents', citation_label: 'Beta' },
                    ],
                });
                const trigger = await ensureRelatedWorkOpen(user);
                expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/a');
                expect(screen.getByTestId('related-work-1-identifier-input')).toHaveValue('ark:/b');
                expect(screen.getByTestId('related-work-2-identifier-input')).toHaveValue('ark:/z');
                fireEvent.change(screen.getAllByRole('textbox', { name: 'Citation label' })[0], { target: { value: 'ZZZ edited' } });
                await user.click(trigger);
                await user.click(trigger);
                expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/a');
                expect(screen.getAllByRole('textbox', { name: 'Citation label' })[0]).toHaveValue('ZZZ edited');
                await user.click(screen.getByTestId('save-draft-button'));
                await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
                const expected = [
                    {
                        id: 30,
                        identifier: 'ark:/z',
                        identifierType: 'ARK',
                        relationType: 'Cites',
                        citationLabel: 'Zulu',
                        source: 'relation_suggestion_assistant',
                    },
                    { id: 10, identifier: 'ark:/a', identifierType: 'ARK', relationType: 'References', citationLabel: 'ZZZ edited' },
                    { id: 20, identifier: 'ark:/b', identifierType: 'ARK', relationType: 'Documents', citationLabel: 'Beta' },
                ];
                expect((post.mock.calls[0][1] as { relatedIdentifiers: unknown[] }).relatedIdentifiers).toEqual(expected);
                expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/a');
                await waitFor(() => expect(screen.getByTestId('save-draft-button')).toBeEnabled());
                await user.click(screen.getAllByRole('button', { name: 'Remove related work' })[1]);
                await user.click(screen.getByTestId('save-draft-button'));
                await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
                expect((post.mock.calls[1][1] as { relatedIdentifiers: unknown[] }).relatedIdentifiers).toEqual(expected.slice(0, 2));
            },
        );

        it('sorts new Related Works only on a fresh saved-editor mount, not on the first save or section remount', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });
            vi.mocked(axios.post).mockResolvedValue({ data: { resource: { id: 42 }, message: 'Draft saved.' }, status: 201 });
            const values: DataCiteFormProps['initialRelatedWorks'] = [
                { identifier: 'ark:/z', identifier_type: 'ARK', relation_type: 'Cites', citation_label: 'Zulu' },
                { identifier: 'ark:/a', identifier_type: 'ARK', relation_type: 'References', citation_label: 'Alpha' },
            ];
            const view = await renderDataCiteForm({
                initialTitles: [{ title: 'First save', titleType: 'main-title' }],
                initialRelatedWorks: values,
            });
            let trigger = await ensureRelatedWorkOpen(user);
            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/z');
            await user.click(screen.getByTestId('save-draft-button'));
            await waitFor(() => expect(mockRouterReplace).toHaveBeenCalled());
            await user.click(trigger);
            await user.click(trigger);
            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/z');
            view.unmount();
            await renderDataCiteForm({
                initialResourceId: '42',
                initialTitles: [{ title: 'First save', titleType: 'main-title' }],
                initialRelatedWorks: values,
            });
            trigger = await ensureRelatedWorkOpen(user);
            expect(trigger).toHaveAttribute('aria-expanded', 'true');
            expect(screen.getByTestId('related-work-0-identifier-input')).toHaveValue('ark:/a');
        });

        it('excludes an empty Related Work card from the draft payload', { timeout: 30000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            await renderForm({
                initialTitles: [{ title: 'Draft with empty Related Work card', titleType: 'main-title' }],
                initialRelatedWorks: [
                    {
                        identifier: '',
                        identifier_type: 'DOI',
                        relation_type: 'Cites',
                        citation_label: null,
                    },
                ],
            });

            await user.click(screen.getByTestId('save-draft-button'));

            const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
            await waitFor(() => expect(mockedAxios.post).toHaveBeenCalledWith('/editor/resources/draft', expect.any(Object), expect.any(Object)));
            const draftCall = mockedAxios.post.mock.calls.find((call) => call[0] === '/editor/resources/draft');
            const body = draftCall?.[1] as { relatedIdentifiers: unknown[] };

            expect(body.relatedIdentifiers).toEqual([]);
        });

        it('trims Related Work payload values, omits whitespace metadata, and excludes empty cards', { timeout: 60000 }, async () => {
            const user = userEvent.setup({ pointerEventsCheck: 0 });

            (axios as unknown as { post: ReturnType<typeof vi.fn> }).post.mockResolvedValue({
                data: { message: 'Resource stored!' },
                status: 200,
            });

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
                    initialYear="2024"
                    initialResourceType="1"
                    initialTitles={[{ title: 'First Title', titleType: 'main-title' }]}
                    initialLicenses={['MIT']}
                    availableDatacenters={availableDatacenters}
                    initialDatacenterId={1}
                    initialRelatedWorks={[
                        {
                            id: 12,
                            identifier: '  10.1234/example  ',
                            identifier_type: 'DOI',
                            relation_type: 'IsReferencedBy',
                            relation_type_information: '  Journal article  ',
                            citation_label: '  Doe, J. (2024): Manual citation. Publisher.  ',
                            source: 'relation_suggestion_assistant',
                            is_repository_curation: true,
                        },
                        {
                            identifier: 'https://example.org/related-work',
                            identifier_type: 'URL',
                            relation_type: 'References',
                            relation_type_information: '   ',
                            citation_label: ' \t ',
                        },
                        {
                            identifier: '   ',
                            identifier_type: 'DOI',
                            relation_type: 'Cites',
                            relation_type_information: null,
                            citation_label: '',
                        },
                    ]}
                    descriptionTypes={descriptionTypes}
                    googleMapsApiKey="test-api-key"
                />,
            );

            await fillRequiredAuthor(user);
            await fillRequiredContributor(user);
            await fillRequiredAbstract(user);

            const saveButton = screen.getByRole('button', { name: /^validate$/i });
            await user.click(saveButton);

            const saveCall = getSaveAxiosCall();
            expect(saveCall).toBeDefined();

            const body = JSON.parse((saveCall![1] as RequestInit).body as string);
            expect(body.relatedIdentifiers).toEqual([
                {
                    id: 12,
                    identifier: '10.1234/example',
                    identifierType: 'DOI',
                    relationType: 'IsReferencedBy',
                    relationTypeInformation: 'Journal article',
                    citationLabel: 'Doe, J. (2024): Manual citation. Publisher.',
                    source: 'relation_suggestion_assistant',
                },
                {
                    identifier: 'https://example.org/related-work',
                    identifierType: 'URL',
                    relationType: 'References',
                },
            ]);
        });
    });
    it('loads vocabulary trees as background requests and shows available trees when one fails', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(fetch).mockImplementation(async (input) => {
            const url = input.toString();
            if (url === '/api/v1/vocabularies/thesauri-availability') {
                return createJsonResponse({ ...thesauriAvailabilityResponse, simple_lithology: { available: true } });
            }
            if (url === '/vocabularies/gcmd-instruments') return createJsonResponse({}, { status: 503 });
            if (url === '/vocabularies/gcmd-platforms') {
                return createJsonResponse({ data: [{ id: 'platform-1', text: 'Research aircraft', children: [] }] });
            }
            return createDefaultFetchResponse(url);
        });

        await renderDataCiteForm({ initialFreeKeywords: ['EPOS'] });
        await ensureControlledVocabulariesOpen(user);
        await user.click(await screen.findByRole('tab', { name: 'Platforms' }));
        expect(await screen.findByText('Research aircraft')).toBeVisible();
        expect(error).toHaveBeenCalledWith('Failed to load vocabulary: instruments');

        for (const slug of [
            'gcmd-science-keywords',
            'gcmd-platforms',
            'gcmd-instruments',
            'chronostrat-timescale',
            'gemet',
            'analytical-methods',
            'euroscivoc',
            'cgi-simple-lithology',
            'msl',
        ]) {
            const path = `/vocabularies/${slug}`;
            const request = vi.mocked(fetch).mock.calls.find(([url]) => url === path);
            expect(new Headers(request?.[1]?.headers).get('X-Requested-With'), path).toBe('XMLHttpRequest');
        }
    });

    it('offers only resource-specific license choices for a new license entry', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        const fetchMock = vi.fn((input: RequestInfo | URL) =>
            input.toString().includes('/api/v1/licenses/ernie?')
                ? Promise.resolve(createJsonResponse([licenses[1]]))
                : createDefaultFetchResponse(input.toString()),
        );
        global.fetch = fetchMock;
        await renderDataCiteForm({ initialResourceType: '1' });
        await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/licenses/ernie?resource_type_id=1', expect.any(Object)));
        const section = getAccordionTrigger(/Licenses and Rights/i);
        if (section.getAttribute('aria-expanded') === 'false') await user.click(section);
        await waitFor(() => expect(screen.queryByText('Loading license choices…')).not.toBeInTheDocument());
        await user.click(screen.getByTestId('license-select-0'));
        expect(screen.getByRole('option', { name: 'Apache License 2.0' })).toBeInTheDocument();
        expect(screen.queryByRole('option', { name: 'MIT License' })).not.toBeInTheDocument();
    });

    it('preserves saved rights when resource-specific license choices exclude them', async () => {
        const user = userEvent.setup({ pointerEventsCheck: 0 });
        global.fetch = vi.fn((input: RequestInfo | URL) =>
            input.toString().includes('/api/v1/licenses/ernie?')
                ? Promise.resolve(createJsonResponse([licenses[1]]))
                : createDefaultFetchResponse(input.toString()),
        );
        await renderDataCiteForm({
            initialResourceType: '1',
            initialLicenses: ['MIT'],
            initialTitles: [{ title: 'Existing licensed resource', titleType: 'main-title' }],
        });
        const section = getAccordionTrigger(/Licenses and Rights/i);
        if (section.getAttribute('aria-expanded') === 'false') await user.click(section);
        await waitFor(() => expect(screen.queryByText('Loading license choices…')).not.toBeInTheDocument());
        expect(screen.getByTestId('license-select-0')).toHaveTextContent('MIT License');
        await user.click(screen.getByTestId('save-draft-button'));
        const mockedAxios = axios as unknown as { post: ReturnType<typeof vi.fn> };
        await waitFor(() =>
            expect(mockedAxios.post).toHaveBeenCalledWith(
                '/editor/resources/draft',
                expect.objectContaining({ licenses: ['MIT'] }),
                expect.any(Object),
            ),
        );
    });
});

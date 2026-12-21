import type { ReactNode } from 'react';
import { afterEach, describe, vi } from 'vitest';

import DataCiteForm from '@/components/curation/datacite-form';
import { Sidebar, SidebarContent, SidebarInset, SidebarProvider } from '@/components/ui/sidebar';

import { expect, page, render, test } from '../helpers/test';

vi.mock('@inertiajs/react', () => ({
    Head: () => null,
    Link: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
    router: { get: vi.fn(), on: vi.fn(() => vi.fn()), post: vi.fn(), put: vi.fn(), reload: vi.fn(), replace: vi.fn(), visit: vi.fn() },
    usePage: () => ({ url: '/editor', props: { curationAccordionOpenItems: null, curationAccordionRevision: null } }),
}));
vi.mock('axios', () => {
    const respond = () => Promise.resolve({ data: {}, status: 200 });
    return { default: { get: vi.fn(respond), post: vi.fn(respond), put: vi.fn(respond), isAxiosError: () => false }, isAxiosError: () => false };
});
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock('@/components/landing-pages/modals/SetupLandingPageModal', () => ({ default: () => null, hasStoredLandingPageDraft: () => false }));

const LICENSES = [
    { id: 1, identifier: 'CC-BY-4.0', name: 'Creative Commons Attribution 4.0 International' },
    { id: 2, identifier: 'MIT', name: 'MIT License' },
];

function answerEditorRequests() {
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
        const { pathname } = new URL(input.toString(), window.location.href);
        if (pathname === '/api/v1/licenses/ernie') return Promise.resolve(Response.json(LICENSES));
        if (pathname.startsWith('/vocabularies/')) return Promise.resolve(Response.json({ data: [] }));
        if (pathname === '/api/v1/vocabularies/pid-availability') return Promise.resolve(Response.json({ pid4inst: { available: true } }));
        if (pathname === '/api/v1/vocabularies/thesauri-availability') return Promise.resolve(Response.json({}));
        if (pathname === '/related-items/vocabularies')
            return Promise.resolve(Response.json({ resourceTypes: [], relationTypes: [], contributorTypes: [] }));
        return Promise.resolve(Response.json([]));
    });
}

/** The desktop app shell around the editor page: the sidebar sits before the main content. */
function AppShell({ children }: { children: ReactNode }) {
    return (
        <SidebarProvider defaultOpen>
            <Sidebar collapsible="icon" variant="inset">
                <SidebarContent>Navigation</SidebarContent>
            </Sidebar>
            <SidebarInset className="min-w-0 overflow-x-clip">
                <header className="flex h-16 shrink-0 items-center border-b px-4">Editor</header>
                <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-x-auto rounded-xl p-4">{children}</div>
            </SidebarInset>
        </SidebarProvider>
    );
}

const sectionTrigger = (value: string) =>
    page.elementLocator(document.querySelector(`[data-accordion-value="${value}"] [data-slot="accordion-trigger"]`)!);

const accordionSectionsAnimating = () =>
    document
        .getAnimations()
        .some(
            (animation) =>
                animation.playState === 'running' && (animation.effect as KeyframeEffect | null)?.target?.matches('[data-slot="accordion-content"]'),
        );

const scrollAnchoring = () => getComputedStyle(document.documentElement).overflowAnchor;

describe('editor validation scroll', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    // Save opens the sections with errors and then scrolls to the first invalid field.
    // Meanwhile, sections open and other content can change size above the visible
    // part. Scroll anchoring answers each change with a scroll adjustment, and WebKit
    // stops a smooth scroll at the first adjustment: on CI, the page stopped far below
    // Resource Information. The editor therefore waits for the sections to open and
    // keeps scroll anchoring off until the scroll has settled.
    test('scrolls to the first invalid field although the layout changes meanwhile', async () => {
        // The desktop size of the Playwright WebKit project.
        await page.viewport(1280, 720);
        answerEditorRequests();
        await render(
            <AppShell>
                {/* A slower opening animation makes the overlap with the scroll certain. */}
                <style>{'[data-slot="accordion-content"][data-state="open"] { animation-duration: 800ms !important; }'}</style>
                <DataCiteForm
                    resourceTypes={[{ id: 1, name: 'Dataset' }]}
                    titleTypes={[{ id: 1, name: 'Main Title', slug: 'main-title' }]}
                    dateTypes={[{ id: 2, name: 'Available', slug: 'Available', description: 'The date the resource is made available.' }]}
                    licenses={LICENSES}
                    languages={[{ id: 1, code: 'en', name: 'English' }]}
                    contributorPersonRoles={[]}
                    contributorInstitutionRoles={[]}
                    authorRoles={[]}
                    descriptionTypes={[{ id: 1, name: 'Abstract', slug: 'Abstract' }]}
                    googleMapsApiKey=""
                />
            </AppShell>,
        );
        await expect.element(page.getByText('No keywords available')).toBeVisible();
        for (const section of ['licenses-rights', 'authors', 'descriptions']) {
            if (sectionTrigger(section).element().getAttribute('aria-expanded') === 'true') await sectionTrigger(section).click();
            await expect.element(sectionTrigger(section)).toHaveAttribute('aria-expanded', 'false');
        }
        await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
        window.scrollTo(0, document.documentElement.scrollHeight);

        const resourceInfo = page.getByTestId('resource-info-section').element() as HTMLElement;
        const atErrorScroll: Array<{ sectionsAnimating: boolean; scrollAnchoring: string }> = [];
        const scrollIntoView = Element.prototype.scrollIntoView;
        vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, options?: boolean | ScrollIntoViewOptions) {
            if (typeof options === 'object' && options.block === 'center') {
                atErrorScroll.push({ sectionsAnimating: accordionSectionsAnimating(), scrollAnchoring: scrollAnchoring() });
                // Content grows during the scroll, as a late web font or a status line would.
                setTimeout(() => {
                    resourceInfo.style.paddingBottom = '400px';
                }, 100);
            }
            scrollIntoView.call(this, options);
        });

        await page.getByTestId('save-resource-button').click();
        await expect.element(page.getByTestId('global-validation-alert')).toBeVisible();

        await expect.poll(() => atErrorScroll, { timeout: 5000 }).toEqual([{ sectionsAnimating: false, scrollAnchoring: 'none' }]);
        // Scroll anchoring is back once the scroll has settled.
        await expect.poll(scrollAnchoring, { timeout: 5000 }).toBe('auto');
        const { top, bottom } = resourceInfo.getBoundingClientRect();
        expect(bottom > 0 && top < window.innerHeight).toBe(true);
    });
});

import type { ReactNode } from 'react';
import { beforeEach, describe, vi } from 'vitest';
import { userEvent } from 'vitest/browser';

import { Sidebar, SidebarContent, SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import Editor from '@/pages/editor';

import { expect, page, render, test } from '../helpers/test';

vi.mock('@inertiajs/react', () => ({
    Head: () => null,
    Link: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
    router: { get: vi.fn(), on: vi.fn(() => vi.fn()), post: vi.fn(), put: vi.fn(), reload: vi.fn(), replace: vi.fn(), visit: vi.fn() },
    usePage: () => ({
        url: '/editor',
        props: {
            // A curator who can register DOIs sees every action and both hints.
            auth: {
                user: {
                    id: 1,
                    name: 'Test User',
                    role: 'curator',
                    can_register_doi: true,
                },
            },
            curationAccordionOpenItems: ['contributors', 'funding-references'],
            curationAccordionRevision: 1,
        },
    }),
}));
vi.mock('sonner', () => ({
    toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock('@/components/landing-pages/modals/SetupLandingPageModal', () => ({ default: () => null, hasStoredLandingPageDraft: () => false }));
// The app shell around the page: the sidebar sits before the main content, and the window scrolls.
vi.mock('@/layouts/app-layout', () => ({
    default: ({ children }: { children: ReactNode }) => (
        <SidebarProvider defaultOpen>
            <Sidebar collapsible="icon" variant="inset">
                <SidebarContent>Navigation</SidebarContent>
            </Sidebar>
            <SidebarInset className="min-w-0 overflow-x-clip">
                <header className="flex h-16 shrink-0 items-center border-b px-4">Editor</header>
                <div className="flex min-h-0 flex-1 flex-col">{children}</div>
            </SidebarInset>
        </SidebarProvider>
    ),
}));

const EDITOR_OPTIONS: Record<string, unknown> = {
    '/api/v1/resource-types/ernie': [{ id: 1, name: 'Dataset' }],
    '/api/v1/title-types/ernie': [{ id: 1, name: 'Main Title', slug: 'main-title' }],
    '/api/v1/description-types/ernie': [{ id: 1, name: 'Abstract', slug: 'Abstract' }],
    '/api/v1/licenses/ernie': [{ id: 1, identifier: 'MIT', name: 'MIT License' }],
    '/api/v1/languages/ernie': [{ id: 1, code: 'en', name: 'English' }],
    '/api/v1/roles/contributor-persons/ernie': [{ id: 1, name: 'Researcher', slug: 'researcher' }],
    '/api/v1/vocabularies/pid-availability': {},
    '/api/v1/vocabularies/thesauri-availability': {},
    '/related-items/vocabularies': { resourceTypes: [], relationTypes: [], contributorTypes: [] },
};

const bar = () => page.getByTestId('editor-floating-actions').element() as HTMLElement;
const top = (element: Element) => Math.round(element.getBoundingClientRect().top);
const bottom = (element: Element) => Math.round(element.getBoundingClientRect().bottom);
const makeAuthorButtons = () => [...document.querySelectorAll<HTMLButtonElement>('button[id$="-make-author"]')];
const scrollToEnd = () => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

async function openEditor(width: number, height: number) {
    await page.viewport(width, height);
    const view = await render(
        <Editor
            googleMapsApiKey=""
            titles={[{ title: 'A dataset', titleType: 'main-title' }]}
            contributors={['Adams', 'Baker', 'Clark', 'Davis'].map((lastName) => ({
                type: 'person',
                firstName: 'Ada',
                lastName,
                roles: ['Researcher'],
            }))}
        />,
    );
    await expect.poll(() => makeAuthorButtons().length).toBe(4);
    await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
    return view;
}

describe('editor action bar', () => {
    beforeEach(() => {
        vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
            const { pathname } = new URL(input.toString(), window.location.href);
            const body = EDITOR_OPTIONS[pathname] ?? (pathname.startsWith('/vocabularies/') ? { data: [] } : []);
            return Promise.resolve(Response.json(body));
        });
    });

    describe.each([
        { width: 1440, height: 900 },
        { width: 1280, height: 720 },
        { width: 768, height: 1024 },
        { width: 390, height: 844 },
    ])('at $width x $height', ({ width, height }) => {
        test('has its own space below the form', async () => {
            await openEditor(width, height);
            const content = document.querySelector('[data-slot="sidebar-inset"]')!.getBoundingClientRect();

            window.scrollTo({ top: 0, behavior: 'instant' });
            await nextFrame();
            // It ends at the window bottom and spans the page, so no field shows beside or behind it.
            expect(bottom(bar())).toBe(height);
            expect(bar().getBoundingClientRect().left).toBeLessThanOrEqual(content.left);
            expect(bar().getBoundingClientRect().right).toBeGreaterThanOrEqual(content.right);
            expect(getComputedStyle(bar()).backgroundColor).not.toMatch(/^(transparent|rgba\(.*, 0\))$/);

            makeAuthorButtons()[1].scrollIntoView({ block: 'end', behavior: 'instant' });
            await nextFrame();
            expect(bottom(makeAuthorButtons()[1])).toBeLessThanOrEqual(top(bar()));

            scrollToEnd();
            await nextFrame();
            expect(bottom([...document.querySelectorAll('[data-slot="accordion-item"]')].at(-1)!)).toBeLessThanOrEqual(top(bar()));
        });

        test('leaves every focused field visible', async () => {
            await openEditor(width, height);
            makeAuthorButtons()[0].focus();

            const covered: string[] = [];
            const last = makeAuthorButtons()[2];
            while (document.activeElement !== last) {
                await userEvent.keyboard('{Tab}');
                const field = document.activeElement!;
                if (bottom(field) > top(bar())) covered.push(field.getAttribute('aria-label') ?? field.id);
            }
            expect(covered).toEqual([]);
        });
    });

    test('keeps the page in place while the focus moves through its actions', async () => {
        await openEditor(1280, 720);
        makeAuthorButtons()[1].scrollIntoView({ block: 'center', behavior: 'instant' });
        await nextFrame();
        const position = window.scrollY;

        const actions = [...bar().querySelectorAll<HTMLElement>('a, button:enabled')];
        actions[0].focus({ preventScroll: true });
        for (const action of actions.slice(1)) {
            await userEvent.keyboard('{Tab}');
            expect(document.activeElement).toBe(action);
        }
        expect(window.scrollY).toBe(position);
    });

    test('stays at the window bottom when the form is shorter than the window', async () => {
        await openEditor(1280, 4200);

        expect(document.documentElement.scrollHeight).toBe(4200);
        expect(bottom(bar())).toBeGreaterThanOrEqual(4200 - 8);
    });

    test('stays at the end of the form in a window that is too short for both', async () => {
        await openEditor(640, 400);
        expect(top(bar())).toBeGreaterThan(400);

        scrollToEnd();
        await nextFrame();
        expect(bottom(bar())).toBeLessThanOrEqual(400);
        expect(getComputedStyle(document.documentElement).scrollPaddingBottom).toBe('auto');
    });

    test('frees its space when the editor closes', async () => {
        const { unmount } = await openEditor(1280, 720);
        const space = () => parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom);
        await expect.poll(space).toBeGreaterThanOrEqual(bar().offsetHeight);

        await unmount();
        expect(space()).toBe(0);
    });
});

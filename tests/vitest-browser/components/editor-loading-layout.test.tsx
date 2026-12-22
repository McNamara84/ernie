import type { ReactNode } from 'react';
import { describe, vi } from 'vitest';

import DataCiteForm from '@/components/curation/datacite-form';
import { Sidebar, SidebarContent, SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import type { InstrumentSelection } from '@/types';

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
const SCIENCE_KEYWORDS = [
    { id: 'earth-science', text: 'EARTH SCIENCE', language: 'en', scheme: 'Science Keywords', schemeURI: '', description: '', children: [] },
];
// Resolved already, so the editor does not ask the registry for their names.
const INSTRUMENTS: InstrumentSelection[] = [
    { pid: '21.T11998/0000-001A-3905-1', pidType: 'Handle', name: 'Fluxgate Magnetometer', resolution: { status: 'matched' } },
];
// The vocabularies enabled when the thesauri availability does not say otherwise.
const VOCABULARY_PATHS = [
    'gcmd-science-keywords',
    'gcmd-platforms',
    'gcmd-instruments',
    'chronostrat-timescale',
    'gemet',
    'analytical-methods',
    'euroscivoc',
].map((slug) => `/vocabularies/${slug}`);

/**
 * Answer the editor's requests, but hold the vocabularies, the license choices,
 * the PID4INST availability and the instrument list until they are released.
 */
function holdLoadingSections({ keywords }: { keywords: boolean }) {
    const held: Array<() => void> = [];
    let holding = true;
    const later = (body: unknown) =>
        holding ? new Promise<Response>((resolve) => held.push(() => resolve(Response.json(body)))) : Promise.resolve(Response.json(body));

    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
        const { pathname } = new URL(input.toString(), window.location.href);
        if (pathname === '/api/v1/licenses/ernie') return later(LICENSES);
        if (pathname === VOCABULARY_PATHS[0]) return later({ data: keywords ? SCIENCE_KEYWORDS : [] });
        if (VOCABULARY_PATHS.includes(pathname)) return later({ data: [] });
        if (pathname === '/api/v1/vocabularies/pid-availability') return later({ pid4inst: { available: true } });
        // Requested only once PID4INST is known to be available.
        if (pathname === '/vocabularies/pid4inst-instruments') return later({ data: [] });
        if (pathname === '/api/v1/vocabularies/thesauri-availability') return Promise.resolve(Response.json({}));
        if (pathname === '/related-items/vocabularies')
            return Promise.resolve(Response.json({ resourceTypes: [], relationTypes: [], contributorTypes: [] }));
        return Promise.resolve(Response.json([]));
    });

    return {
        get pending() {
            return held.length;
        },
        release() {
            holding = false;
            for (const resolve of held.splice(0)) resolve();
        },
    };
}

const nextFrames = (count: number) =>
    new Promise<void>((resolve) => {
        const step = (left: number) => (left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1)));
        step(count);
    });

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

function sectionTrigger(name: string) {
    const trigger = [...document.querySelectorAll<HTMLElement>('[data-slot="accordion-trigger"]')].find((element) =>
        element.textContent?.includes(name),
    );
    if (!trigger) throw new Error(`The ${name} section is missing.`);
    return trigger;
}

/** Window positions of every section heading and of the license field. */
function controlPositions() {
    const top = (element: Element) => Math.round(element.getBoundingClientRect().top);
    const sections = [...document.querySelectorAll<HTMLElement>('[data-slot="accordion-item"]')].map((item) => [
        item.dataset.accordionValue,
        top(item.querySelector('[data-slot="accordion-trigger"]')!),
    ]);
    return Object.fromEntries([...sections, ['license-select-0', top(page.getByTestId('license-select-0').element())]]);
}

// Failure traces are saved under the test name, so names stay short enough for
// the Windows path limit.
describe('editor loading', () => {
    test.each([
        { place: 'page top', keywords: false, instruments: false, scroll: () => window.scrollTo(0, 0) },
        { place: 'page top', keywords: true, instruments: false, scroll: () => window.scrollTo(0, 0) },
        {
            place: 'vocabularies in view',
            keywords: true,
            instruments: false,
            scroll: () => sectionTrigger('Controlled Vocabularies').scrollIntoView({ block: 'start' }),
        },
        {
            place: 'vocabularies above',
            keywords: false,
            instruments: false,
            scroll: () => sectionTrigger('Dates').scrollIntoView({ block: 'start' }),
        },
        {
            place: 'instruments in view',
            keywords: false,
            instruments: true,
            scroll: () => sectionTrigger('Related Items').scrollIntoView({ block: 'start' }),
        },
    ])('keeps sections in place: $place, keywords $keywords', async ({ keywords, instruments, scroll }) => {
        const requests = holdLoadingSections({ keywords });
        await render(
            <AppShell>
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
                    initialResourceType="1"
                    initialInstruments={instruments ? INSTRUMENTS : []}
                />
            </AppShell>,
        );
        const instrumentSearch = page.getByRole('combobox', { name: 'Add Instrument' });
        await expect.element(page.getByText('Loading vocabularies...')).toBeVisible();
        await expect.element(page.getByText('Loading license choices…')).toBeVisible();
        await expect.element(instrumentSearch).toBeDisabled();
        await expect.element(page.getByText(instruments ? INSTRUMENTS[0].name : 'Loading instruments…')).toBeVisible();
        // The vocabularies, the license choices and the PID4INST availability.
        await expect.poll(() => requests.pending).toBe(VOCABULARY_PATHS.length + 2);
        await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));

        scroll();
        await nextFrames(2);
        const scrollY = window.scrollY;
        const before = controlPositions();

        requests.release();
        await expect.element(page.getByText('Loading vocabularies...')).not.toBeInTheDocument();
        await expect.element(page.getByText('Loading license choices…')).not.toBeInTheDocument();
        await expect.element(page.getByText(keywords ? 'EARTH SCIENCE' : 'No keywords available')).toBeVisible();
        // Enabled once PID4INST is available and the instrument list has loaded.
        await expect.element(instrumentSearch).toBeEnabled();
        await expect.element(page.getByText('Loading instruments…')).not.toBeInTheDocument();
        await nextFrames(2);

        const after = controlPositions();
        expect(after['funding-references'], 'Funding References moved').toBe(before['funding-references']);
        expect(after).toEqual(before);
        expect(window.scrollY).toBe(scrollY);
    });
});

describe('app sidebar', () => {
    test('keeps scroll anchoring working', async () => {
        await render(
            <AppShell>
                <div data-testid="growing-content" style={{ height: 600 }} />
                <div style={{ height: 3000, paddingTop: 800 }}>
                    <button type="button">Choose start date</button>
                </div>
            </AppShell>,
        );
        const button = page.getByRole('button', { name: 'Choose start date' }).element();
        button.scrollIntoView({ block: 'center' });
        await nextFrames(2);
        const scrollY = window.scrollY;
        const top = button.getBoundingClientRect().top;

        (page.getByTestId('growing-content').element() as HTMLElement).style.height = '712px';
        await nextFrames(2);

        expect(button.getBoundingClientRect().top).toBe(top);
        expect(window.scrollY).toBe(scrollY + 112);
    });
});

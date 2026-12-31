import type { ReactNode } from 'react';
import { onTestFinished, vi } from 'vitest';

import Portal from '@/pages/portal';
import type { PortalContext, PortalPageProps, PortalResource } from '@/types/portal';

import { expect, page, render, test } from '../helpers/test';

vi.mock('@inertiajs/react', () => ({
    Head: () => null,
    router: { get: vi.fn(), on: vi.fn(() => vi.fn()) },
    usePage: () => ({ url: '/', props: {} }),
}));
vi.mock('@/hooks/use-navigation-status', () => ({ useNavigationStatus: () => ({ isNavigating: false }) }));
vi.mock('@/layouts/portal-layout', () => ({
    default: ({ children }: { children?: ReactNode }) => <main className="flex h-dvh flex-col overflow-hidden">{children}</main>,
}));
vi.mock('@/components/portal/PortalMap', () => ({ PortalMap: () => null }));
// Shows the given count without asking the server for the missing total.
vi.mock('@/hooks/use-portal-pagination', () => ({
    usePortalPagination: (_basePath: string, pagination: PortalPageProps['pagination']) => ({ pagination, retryCount: vi.fn() }),
}));

const PORTALS: PortalContext[] = [
    { kind: 'doi', title: 'Data Portal', basePath: '/doi-search', showResourceTypeFilter: true },
    { kind: 'igsn', title: 'IGSN Portal', basePath: '/igsn-search', showResourceTypeFilter: false },
];

const LONG_TITLE = 'Continuous borehole temperature and strain measurements from the scientific drilling project '.repeat(4).trim();

function resources(isIgsn: boolean): PortalResource[] {
    const base: PortalResource = {
        id: 1,
        doi: '10.5880/GFZ.MANUAL-TEST.2026.001.WITH.A.LONG.SUFFIX',
        title: LONG_TITLE,
        creators: [{ name: 'Musterfrau' }, { name: 'Mustermann' }, { name: 'Beispiel' }],
        searchMatches: [],
        year: 2026,
        resourceType: 'Dataset',
        resourceTypeSlug: 'dataset',
        isIgsn,
        geoLocations: [],
        landingPageUrl: '/landing-page',
    };

    return [
        base,
        { ...base, id: 2, title: 'Short title', landingPageUrl: null },
        { ...base, id: 3, title: 'UnbrokenSampleIdentifier_'.repeat(12) },
        {
            ...base,
            id: 4,
            resourceType: 'Computational Notebook',
            creators: [{ name: 'Helmholtz Centre for Geosciences Potsdam' }, { name: 'International Continental Scientific Drilling Program' }],
            searchMatches: [
                { display_value: 'Musterfrau, Maximiliane '.repeat(8).trim(), matched_field: 'name', roles: ['contact_person', 'author'] },
            ],
        },
    ];
}

function pageProps(portal: PortalContext): PortalPageProps {
    return {
        portal,
        mapConfig: { maxZoom: 7, basemap: { provider: 'openfreemap', styleUrl: 'https://tiles.example.org/style', language: 'en' } },
        resources: resources(portal.kind === 'igsn'),
        pagination: {
            current_page: 1,
            last_page: 1,
            per_page: 20,
            total: 4,
            from: 1,
            to: 4,
            has_more: false,
            count_status: 'ready',
            filter_fingerprint: 'layout',
        },
        filters: {
            query: null,
            type: [],
            keywords: [],
            sampleTypes: [],
            materials: [],
            classifications: [],
            geologicalAges: [],
            geologicalUnits: [],
            community: [],
            bounds: null,
            temporal: null,
        },
        sorting: { active: 'year-desc', options: ['relevance', 'recent', 'year-desc', 'year-asc', 'title-asc', 'title-desc'] },
        temporalRange: {},
        resourceTypeFacets: [],
        communityFacets: [],
    };
}

/** The phone view, the narrowest and a wide desktop panel, and the single list of a tablet. */
const WIDTHS = [375, 1024, 1280, 1400, 1920];

test.each(PORTALS.flatMap((portal) => WIDTHS.map((width) => ({ portal, kind: portal.kind, width }))))(
    'keeps $kind titles, authors and years visible at $width px',
    async ({ portal, width }) => {
        await page.viewport(width, 900);
        await render(<Portal {...pageProps(portal)} />);
        await expect.element(page.getByText('Short title')).toBeVisible();

        const viewport = page.getByTestId('portal-results-list').element().querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
        const panel = viewport.getBoundingClientRect();
        expect(viewport.scrollWidth).toBeLessThanOrEqual(viewport.clientWidth);

        const rows = [...viewport.querySelectorAll<HTMLElement>('[data-slot="portal-result-card"]')].map((card) => {
            const title = card.querySelector<HTMLElement>('[data-testid="portal-result-title"]')!;
            const [author, year] = card.querySelector('[data-testid="portal-result-meta"]')!.children;
            const lineHeight = Number.parseFloat(getComputedStyle(title).lineHeight);
            const inside = (element: Element) => {
                const { left, right, width: elementWidth } = element.getBoundingClientRect();
                return elementWidth > 0 && left >= panel.left && right <= panel.right;
            };

            return {
                cardInside: inside(card),
                titleReadable: inside(title) && title.getBoundingClientRect().width >= 150,
                titleLines: Math.round(title.getBoundingClientRect().height / lineHeight) <= 2,
                authorInside: inside(author) && author.getBoundingClientRect().width >= 50,
                yearComplete: inside(year) && year.scrollWidth <= year.clientWidth + 1 && year.textContent === '2026',
            };
        });

        expect(rows).toEqual(
            Array.from({ length: 4 }, () => ({
                cardInside: true,
                titleReadable: true,
                titleLines: true,
                authorInside: true,
                yearComplete: true,
            })),
        );
    },
);

test.each([
    // On the narrowest phones, only the interim text of the first pages fits on one line.
    { width: 320, from: 1, to: 20 },
    ...WIDTHS.map((width) => ({ width, from: 9981, to: 10000 })),
])('keeps the order and page size inside the list and in place while counting at $width px', async ({ width, from, to }) => {
    const props = pageProps(PORTALS[0]);
    // Browsers show a system font until the app font is cached. Take a wide one, so the result does not depend on the machine.
    document.documentElement.style.setProperty('--font-sans', "Verdana, 'DejaVu Sans', sans-serif");
    onTestFinished(() => void document.documentElement.style.removeProperty('--font-sans'));
    await page.viewport(width, 900);
    const measure = async (pagination: Partial<PortalPageProps['pagination']>, text: string) => {
        const { unmount } = await render(<Portal {...props} pagination={{ ...props.pagination, from, to, ...pagination }} />);
        await expect.element(page.getByText(text)).toBeVisible();
        await expect.element(page.getByRole('combobox', { name: 'Sort by' })).toHaveTextContent('Publication year (newest first)');
        const panel = page.getByTestId('portal-results-list').element().getBoundingClientRect();
        const controls = ['Sort by', 'Results per page'].map((name) => {
            const { top, left, right } = page.getByRole('combobox', { name }).element().getBoundingClientRect();
            return { top, left, inside: left >= panel.left && right <= panel.right };
        });
        await unmount();
        return controls;
    };

    const pending = await measure({ total: null, last_page: null, count_status: 'pending' }, `Showing ${from}-${to} results (counting total...)`);
    const ready = await measure({ total: 12345 }, `Showing ${from}-${to} of 12,345 results`);
    expect(ready).toEqual(pending);
    expect(ready.map(({ inside }) => inside)).toEqual([true, true]);
});

test('shortens a long title with an ellipsis', async () => {
    await page.viewport(375, 900);
    await render(<Portal {...pageProps(PORTALS[0])} />);
    const title = page.getByText(LONG_TITLE).first();
    await expect.element(title).toBeVisible();

    const element = title.element() as HTMLElement;
    expect(element.scrollHeight).toBeGreaterThan(element.clientHeight);
    expect(getComputedStyle(element).webkitLineClamp).toBe('2');
});

test.each([
    { width: 320, lastPage: 2500 },
    { width: 375, lastPage: 40 },
    { width: 375, lastPage: 2500 },
    { width: 1280, lastPage: 40 },
    { width: 1280, lastPage: 2500 },
    { width: 1400, lastPage: 2500 },
])('keeps the pagination of $lastPage pages inside the list at $width px', async ({ width, lastPage }) => {
    const props = pageProps(PORTALS[1]);
    const current = lastPage / 2;
    // Browsers show a system font until the app font is cached. Take a wide one, so the result does not depend on the machine.
    document.documentElement.style.setProperty('--font-sans', "Verdana, 'DejaVu Sans', sans-serif");
    onTestFinished(() => void document.documentElement.style.removeProperty('--font-sans'));
    await page.viewport(width, 900);
    await render(
        <Portal {...props} pagination={{ ...props.pagination, current_page: current, last_page: lastPage, total: lastPage * 20, has_more: true }} />,
    );
    const next = page.getByRole('button', { name: 'Next', exact: true });
    await expect.element(next).toBeVisible();

    const panel = page.getByTestId('portal-results-list').element().getBoundingClientRect();
    const buttons = [...next.element().parentElement!.querySelectorAll('button')];
    const box = (name: string) => buttons.find((button) => button.textContent === name)!.getBoundingClientRect();
    const outside = buttons.filter((button) => {
        const { left, right, bottom } = button.getBoundingClientRect();
        return left < panel.left || right > panel.right || bottom > panel.bottom;
    });

    expect(buttons.map((button) => button.textContent)).toEqual([
        'Previous',
        '1',
        ...[-1, 0, 1].map((step) => `${current + step}`),
        `${lastPage}`,
        'Next',
    ]);
    expect(outside.map((button) => button.textContent)).toEqual([]);
    // Both step buttons share one row, whether or not the page numbers fit between them.
    expect(box('Previous').top).toBe(box('Next').top);
});

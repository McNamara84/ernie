import { router } from '@inertiajs/react';
import { createMockPortalPageProps } from '@tests/vitest/test-helpers/factories';
import type { ReactNode } from 'react';
import { vi } from 'vitest';

import Portal from '@/pages/portal';
import type { PortalContext } from '@/types/portal';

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

const PORTALS: PortalContext[] = [
    { kind: 'doi', title: 'Data Portal', basePath: '/doi-search', showResourceTypeFilter: true },
    { kind: 'igsn', title: 'IGSN Portal', basePath: '/igsn-search', showResourceTypeFilter: false },
];

test.each(PORTALS.flatMap((portal) => [320, 375].map((width) => ({ portal, kind: portal.kind, width }))))(
    'keeps Clear and the close button of the $kind filter drawer apart at $width px',
    async ({ portal, width }) => {
        await page.viewport(width, 700);
        await render(<Portal {...createMockPortalPageProps({ filters: { community: ['GFZ'] } })} portal={portal} />);
        await page.getByTestId('portal-filter-drawer-trigger').click();

        const drawer = page.getByRole('dialog', { name: 'Search filters' });
        const clear = drawer.getByRole('button', { name: 'Clear all filters' });
        const close = drawer.getByRole('button', { name: 'Close' });
        await expect.element(clear).toBeVisible();
        await Promise.all(
            drawer
                .element()
                .getAnimations()
                .map((animation) => animation.finished),
        );

        const panelBox = drawer.element().getBoundingClientRect();
        const clearBox = clear.element().getBoundingClientRect();
        const closeBox = close.element().getBoundingClientRect();
        expect(clearBox.left).toBeGreaterThanOrEqual(panelBox.left);
        expect(closeBox.right).toBeLessThanOrEqual(panelBox.right);
        // The close button is only 16 px wide, so WCAG 2.5.8 asks for 12 px free space around its center.
        expect(closeBox.left + closeBox.width / 2 - clearBox.right).toBeGreaterThanOrEqual(12);

        // A tap on the right end of Clear clears the filters and leaves the drawer open.
        vi.mocked(router.get).mockClear();
        await clear.click({ position: { x: clearBox.width - 2, y: clearBox.height / 2 } });
        expect(router.get).toHaveBeenCalledOnce();
        await expect.element(drawer).toBeVisible();

        await close.click();
        await expect.element(drawer).not.toBeInTheDocument();
    },
);

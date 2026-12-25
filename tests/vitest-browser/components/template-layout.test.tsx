import { vi } from 'vitest';

import LandingPageTemplatesPage from '@/pages/landing-page-templates';
import type { LandingPageTemplateConfig } from '@/types/landing-page';

import { commands, expect, page, render, test } from '../helpers/test';

const reload = vi.hoisted(() => vi.fn());

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/layouts/app-layout', () => ({ default: ({ children }: { children?: React.ReactNode }) => children }));
vi.mock('@inertiajs/react', () => ({
    Head: () => null,
    Link: ({ href, children }: { href: string; children?: React.ReactNode }) => <a href={href}>{children}</a>,
    router: { reload },
    usePage: () => ({
        props: {
            auth: { user: { can_manage_landing_page_templates: true } },
            templates: [template],
            communities: [],
            dateTypes: [],
            relationTypes: [],
            logoUploadConstraints: {
                minWidth: 1080,
                minHeight: 120,
                recommendedWidth: 1800,
                recommendedHeight: 200,
                maxWidth: 2700,
                maxHeight: 300,
                aspectRatio: '9:1',
                aspectRatioValue: 9,
                maxSizeKb: 2048,
                formats: ['PNG'],
            },
        },
    }),
}));

const template: LandingPageTemplateConfig = {
    id: 2,
    name: 'Browser layout',
    slug: 'browser-layout',
    is_default: false,
    template_type: 'resource',
    logo_path: null,
    logo_filename: null,
    logo_url: null,
    right_column_order: [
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
    ],
    left_column_order: ['files', 'citation', 'dates', 'contact', 'related_work'],
    hidden_sections: [],
    creator_display_limit: 50,
    contributor_display_limit: 50,
    citation_author_display_limit: 50,
    excluded_date_type_ids: [],
    excluded_relation_type_ids: [],
    created_by: null,
    creator: null,
    landing_pages_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
};

/** Answers the save request and returns the payloads that were sent. */
async function interceptSave() {
    await commands.mockApi([{ path: '/landing-pages/2', method: 'PUT', body: {} }]);
    const fetchSpy = vi.spyOn(window, 'fetch');

    return () => fetchSpy.mock.calls.flatMap(([, init]) => (init?.method === 'PUT' ? [JSON.parse(init.body as string)] : []));
}

test('persists module ordering after actual keyboard dragging in the template editor', async ({ user }) => {
    const saved = await interceptSave();
    await render(<LandingPageTemplatesPage />);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('tab', { name: 'Cards & titles' }).click();
    const handle = page.getByRole('button', { name: 'Reorder Creators / Authors', exact: true });
    handle.element().focus();
    await user.keyboard('[Space]');
    await expect.element(handle).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{ArrowDown}');
    await user.keyboard('[Space]');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(() => saved().length).toBe(1);
    const order = saved()[0].right_column_order as string[];
    expect(order.indexOf('contributors')).toBeLessThan(order.indexOf('creators'));
    expect(reload).toHaveBeenCalledExactlyOnceWith({ only: ['templates', 'communities'] });
});

test('hides and restores a module through its real column controls before saving', async () => {
    const saved = await interceptSave();
    await render(<LandingPageTemplatesPage />);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('tab', { name: 'Cards & titles' }).click();
    await page.getByRole('button', { name: 'Hide Keywords / Subjects', exact: true }).click();
    await expect.element(page.getByRole('button', { name: 'Show Keywords / Subjects in right column', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Show Keywords / Subjects in right column', exact: true }).click();
    await expect.element(page.getByRole('button', { name: 'Hide Keywords / Subjects', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(() => saved().length).toBe(1);
    expect(saved()[0].hidden_sections).not.toContain('keywords');
    expect(saved()[0].right_column_order).toContain('keywords');
});

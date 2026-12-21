import { expect, test } from '@playwright/test';

import { communities, openCommunities, useCommunityCatalogue } from '../helpers/communities';
import { openFind } from '../helpers/find';
import { expectFocusReturnedTo } from '../helpers/test-helpers';

test.describe('Communities', () => {
    for (const width of [320, 768, 1024, 1440]) {
        test(`renders every production community with working logos and exact search links at ${width}px`, async ({ page }, testInfo) => {
            await page.setViewportSize({ width, height: 900 });
            await useCommunityCatalogue(page);
            expect((await openCommunities(page))?.status()).toBe(200);
            await expect(page).toHaveTitle(/^Communities(?:\s|$)/);
            await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://dataservices.gfz.de/communities');
            const cells = page.getByRole('list', { name: 'Communities' }).getByRole('listitem');
            await expect(cells).toHaveCount(communities.length);
            for (const [index, community] of communities.entries()) {
                const cell = cells.nth(index);
                const link = cell.getByRole('link', { name: /^View publications:/ });
                const url = new URL((await link.getAttribute('href'))!, page.url());
                expect(url.pathname).toBe('/doi-search');
                expect([...url.searchParams.entries()]).toEqual([['community[]', community.communityName]]);
                await expect(link).toContainText(community.shortName);
                await expect(cell.getByRole('link', { name: /^About this community:/ })).toHaveAttribute(
                    'href',
                    `/communities/description#${community.slug}`,
                );
                await link.scrollIntoViewIfNeeded();
                if (community.logo) {
                    await expect
                        .poll(() => cell.locator('img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0))
                        .toBe(true);
                }
                const box = await link.boundingBox();
                expect(box!.x).toBeGreaterThanOrEqual(0);
                expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
            }
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
            await page.screenshot({ path: testInfo.outputPath(`communities-${width}.png`), fullPage: true });
        });
    }

    test('serves previously published catalogue images through the web server', async ({ request }) => {
        for (const [oldPath, path] of [
            ['/images/data-centres/25_arbodat.png', '/images/communities/25_arbodat.png'],
            ['/images/find/data-centres.png', '/images/find/communities.png'],
        ]) {
            const redirect = await request.get(oldPath + '?v=1', { maxRedirects: 0 });
            expect(redirect.status()).toBe(301);
            expect(new URL(redirect.headers().location, redirect.url()).href).toBe(new URL(path + '?v=1', redirect.url()).href);
            const image = await request.get(path);
            expect(image.status()).toBe(200);
            expect(image.headers()['content-type']).toContain('image/png');
        }
    });

    test('preserves catalogue bookmarks and focuses their published description', async ({ page }) => {
        await openCommunities(page, '/communities/description');
        const panel = page.getByRole('main').locator('[data-slot="accordion-item"]').first();
        const slug = (await panel.count()) ? await panel.getAttribute('id') : null;
        const bookmark = (slug ?? 'fid-geo').replace(/^community-([a-f0-9]{64})$/, 'datacenter-$1');
        await openCommunities(page, '/data-centres/description?from=bookmark#' + bookmark);
        await expect(page).toHaveURL(
            (url) => url.pathname === '/communities/description' && url.hash === '#' + bookmark && url.searchParams.get('from') === 'bookmark',
        );
        if (slug) {
            const heading = page.locator('#' + slug).getByRole('button');
            await expect(heading).toBeFocused();
            await expect(heading).toHaveAttribute('aria-expanded', 'true');
        } else {
            await expect(page.getByText('No communities with published DOI resources are currently available.')).toBeVisible();
        }
    });

    test('supports accordion keyboard interaction, direct links and browser history', async ({ page }) => {
        await useCommunityCatalogue(page);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openCommunities(page, '/communities/description');
        const triggers = page.getByRole('main').getByRole('button');
        await expect(triggers).toHaveCount(communities.length);
        for (const trigger of await triggers.all()) await expect(trigger).toHaveAttribute('aria-expanded', 'false');
        const fid = page.locator('#fid-geo').getByRole('button');
        const gfz = page.locator('#gfz').getByRole('button');
        await fid.focus();
        await page.keyboard.press('Enter');
        await gfz.focus();
        await page.keyboard.press('Space');
        await expect(fid).toHaveAttribute('aria-expanded', 'true');
        await expect(gfz).toHaveAttribute('aria-expanded', 'true');
        await page
            .locator('#fid-geo')
            .getByRole('link', { name: /^Direct link:/ })
            .click();
        await expect(fid).toBeFocused();
        await page
            .locator('#gfz')
            .getByRole('link', { name: /^Direct link:/ })
            .click();
        await expect(gfz).toBeFocused();
        await fid.click();
        await expect(fid).toHaveAttribute('aria-expanded', 'false');
        await page.goBack();
        await expect(fid).toHaveAttribute('aria-expanded', 'true');
        await expect(fid).toBeFocused();
        await page.goForward();
        await expect(gfz).toBeFocused();
        await gfz.click();
        await expect(gfz).toHaveAttribute('aria-expanded', 'false');
        await openCommunities(page, '/communities/description#fid%2Dgeo');
        await expect(fid).toHaveAttribute('aria-expanded', 'true');
        await expect(fid).toBeFocused();
        await expect(page.locator('#gfz').getByRole('button')).toHaveAttribute('aria-expanded', 'false');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(fid).toHaveAttribute('aria-expanded', 'true');
        await expect(fid).toBeFocused();
    });

    test('opens a community search with one tap on a touch screen', async ({ browser, baseURL }) => {
        const context = await browser.newContext({
            baseURL,
            viewport: { width: 390, height: 844 },
            hasTouch: true,
            ignoreHTTPSErrors: true,
            extraHTTPHeaders: { 'X-ERNIE-Playwright-Test': '1' },
        });
        try {
            const page = await context.newPage();
            await useCommunityCatalogue(page);
            await openCommunities(page);
            const link = page.locator('.community-link').first();
            await expect(link.locator('.community-label')).toBeVisible();
            await expect(link.locator('.community-overlay')).toHaveCSS('opacity', '0');
            await link.tap();
            await expect(page).toHaveURL(/\/doi-search\?/);
            expect([...new URL(page.url()).searchParams.entries()]).toEqual([
                [expect.stringMatching(/^community\[(?:0)?\]$/), communities[0].communityName],
            ]);
        } finally {
            await context.close();
        }
    });

    for (const width of [390, 1440]) {
        test(`opens the Communities menu link and explores the catalogue at ${width}px`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            await openFind(page);
            const mobile = width < 768;
            await page.getByRole('button', { name: mobile ? 'Open menu' : 'Find', exact: true }).click();
            const menu = mobile ? page.getByTestId('mobile-menu') : page.getByRole('menu');
            const menuLink = menu.getByRole(mobile ? 'link' : 'menuitem', { name: 'Communities', exact: true });
            await menuLink.click();
            await expect(page).toHaveURL(/\/communities$/);
            await page.goBack();
            await expect(page).toHaveURL(/\/find$/);
            await page.getByRole('main').getByRole('link', { name: 'Communities', exact: true }).click();
            await expect(page).toHaveURL(/\/communities$/);
            await expect(page.getByRole('heading', { level: 1 })).toHaveText('Communities');
            const menuButton = page.getByRole('button', { name: mobile ? 'Open menu' : 'Find', exact: true });
            await menuButton.click();
            await expect(menuLink).toHaveAttribute('aria-current', 'page');
            await page.keyboard.press('Escape');
            // The Find menu scrolls its button back into view when it returns focus,
            // which can move the page while a catalogue link is being clicked.
            if (!mobile) await expectFocusReturnedTo(menuButton);
            const links = page.getByRole('main').getByRole('link', { name: /^View publications:/ });
            if ((await links.count()) === 0) {
                await expect(page.getByText('No communities with published DOI resources are currently available.')).toBeVisible();
                return;
            }
            const selected = new URL((await links.first().getAttribute('href'))!, page.url()).searchParams.get('community[]')!;
            await page
                .getByRole('main')
                .getByRole('link', { name: /^About this community:/ })
                .first()
                .click();
            await expect(page).toHaveURL(/\/communities\/description#/);
            const trigger = page.getByRole('main').getByRole('button', { expanded: true });
            await expect(trigger).toHaveCount(1);
            await expect(trigger).toBeFocused();
            await page.getByRole('link', { name: 'Back to communities' }).click();
            await expect(page).toHaveURL(/\/communities$/);
            await page
                .getByRole('main')
                .getByRole('link', { name: /^View publications:/ })
                .first()
                .click();
            await expect(page).toHaveURL(/\/doi-search\?/);
            // Inertia normalises [] to [0] when serialising a Link visit.
            expect([...new URL(page.url()).searchParams.entries()]).toEqual([[expect.stringMatching(/^community\[(?:0)?\]$/), selected]]);
            if (mobile) await page.getByRole('button', { name: /^Filters/ }).click();
            const checkbox = page.getByRole('checkbox', { name: selected, exact: false });
            await expect(checkbox).toBeChecked();
            const search = page.getByRole('combobox', { name: 'Search', exact: true });
            await search.fill('geoscience');
            await search.press('Enter');
            await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('geoscience');
            expect(
                [...new URL(page.url()).searchParams.entries()].filter(([key]) => /^community\[\d*\]$/.test(key)).map(([, value]) => value),
            ).toEqual([selected]);
            await expect(checkbox).toBeChecked();
            await page.getByRole('button', { name: 'Clear all filters', exact: true }).click();
            await expect(page).toHaveURL(/\/doi-search\?per_page=20$/);
            const communityPanel = page.getByRole('button', { name: 'Community', exact: true });
            // Filter updates preserve the workspace, including the open accordion.
            await expect(communityPanel).toHaveAttribute('aria-expanded', 'true');
            await expect(checkbox).not.toBeChecked();
            await expect(search).toHaveValue('');
            await expect(page.getByRole('button', { name: 'Clear all filters', exact: true })).toBeHidden();
        });
    }

    test('handles an empty catalogue on both pages', async ({ page }) => {
        await useCommunityCatalogue(page, []);
        for (const path of ['/communities', '/communities/description']) {
            await openCommunities(page, path);
            await expect(page.getByText('No communities with published DOI resources are currently available.')).toBeVisible();
            await expect(page.getByRole('link', { name: 'Explore the Data Portal' })).toHaveAttribute('href', '/doi-search');
        }
    });
});

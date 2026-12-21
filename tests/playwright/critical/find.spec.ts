import { expect, type Locator, test } from '@playwright/test';

import { openFind } from '../helpers/find';
import { openHomepage } from '../helpers/homepage';
import { expectFocusReturnedTo } from '../helpers/test-helpers';

async function openInNewTab(link: Locator) {
    const newTab = link.page().context().waitForEvent('page');
    await link.click({ modifiers: ['ControlOrMeta'] });
    return newTab;
}

test.describe('Find overview', () => {
    test('navigates back from the legal notice in the current tab and in a new tab', async ({ page }) => {
        await openFind(page);
        const legalNotice = page.getByRole('navigation', { name: 'Footer navigation' }).getByRole('link', { name: 'Legal Notice' });
        const newTab = await openInNewTab(legalNotice);
        await expect(newTab).toHaveURL(/\/legal-notice$/);
        await newTab.getByRole('button', { name: 'Back', exact: true }).click();
        await expect(newTab.getByRole('heading', { name: 'Welcome to GFZ Data Services' })).toBeVisible();
        await newTab.close();

        await legalNotice.click();
        await expect(page).toHaveURL(/\/legal-notice$/);
        await page.getByRole('button', { name: 'Back', exact: true }).click();
        await expect(page).toHaveURL(/\/find$/);
        await expect(page.getByRole('heading', { level: 1, name: 'Find', exact: true })).toBeVisible();
    });

    test('returns to the homepage when the legal notice has only forward history', async ({ page }) => {
        await openFind(page);
        const tab = await openInNewTab(page.getByRole('navigation', { name: 'Footer navigation' }).getByRole('link', { name: 'Legal Notice' }));
        await expect(tab).toHaveURL(/\/legal-notice$/);
        expect(await tab.evaluate(() => window.history.length)).toBe(1);
        await tab.getByRole('contentinfo').getByRole('link', { name: 'About', exact: true }).click();
        await expect(tab.getByRole('heading', { name: 'About ERNIE' })).toBeVisible();

        await tab.goBack();
        await expect(tab).toHaveURL(/\/legal-notice$/);
        expect(await tab.evaluate(() => window.history.length)).toBeGreaterThan(1);
        await tab.getByRole('button', { name: 'Back', exact: true }).click();
        await expect(tab.getByRole('heading', { name: 'Welcome to GFZ Data Services' })).toBeVisible();
    });

    for (const width of [320, 768, 1024, 1440]) {
        test(`serves the complete public overview at ${width}px`, async ({ page }, testInfo) => {
            await page.setViewportSize({ width, height: 900 });
            const response = await openFind(page);
            expect(response?.status()).toBe(200);
            await expect(page).toHaveTitle(/^Find(?:\s|$)/);
            await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://dataservices.gfz.de/find');
            await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Data Portal and IGSN Portal/);
            await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText([
                'Data Portal',
                'Communities',
                'Research Infrastructures at GFZ',
                'IGSN Portal',
            ]);
            for (const heading of await page.getByRole('heading', { level: 2 }).all()) {
                await heading.scrollIntoViewIfNeeded();
                await expect(heading).toBeVisible();
            }
            const sections = await page.getByRole('main').getByRole('region').all();
            for (const [index, section] of sections.entries()) {
                const image = section.getByRole('img');
                await image.scrollIntoViewIfNeeded();
                await expect(image).toBeVisible();
                await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
                const geometry = await section.evaluate((element) => {
                    const image = element.querySelector('img')!;
                    const picture = image.getBoundingClientRect();
                    const copy = element.querySelector('h2')!.parentElement!.getBoundingClientRect();
                    return {
                        picture: { left: picture.left, right: picture.right, bottom: picture.bottom },
                        copy: { left: copy.left, right: copy.right, top: copy.top },
                        ratio: picture.width / picture.height,
                        originalRatio: image.naturalWidth / image.naturalHeight,
                    };
                });
                expect(geometry.ratio).toBeCloseTo(geometry.originalRatio, 1);
                if (width < 1024) {
                    expect(geometry.picture.bottom).toBeLessThan(geometry.copy.top);
                } else if (index % 2 === 0) {
                    expect(geometry.picture.right).toBeLessThan(geometry.copy.left);
                } else {
                    expect(geometry.copy.right).toBeLessThan(geometry.picture.left);
                }
            }
            await page.getByRole('navigation', { name: 'Footer navigation' }).scrollIntoViewIfNeeded();
            await expect(page.getByRole('link', { name: 'Communities', exact: true })).toHaveAttribute(
                'href',
                '/communities',
            );
            await expect(page.getByRole('link', { name: 'MESI', exact: true })).toHaveAttribute(
                'href',
                'https://www.gfz.de/en/research/topics/our-research-program/research-infrastructures/mesi',
            );
            await expect(page.getByRole('navigation', { name: 'Footer navigation' })).toBeVisible();
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
            await page.screenshot({ path: testInfo.outputPath(`find-${width}.png`), fullPage: true });
        });
    }

    for (const width of [390, 1440]) {
        test(`navigates from Home through Overview to each portal and back at ${width}px`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            await openHomepage(page);
            const mobile = width < 768;
            const menuButton = () => page.getByRole('button', { name: mobile ? 'Open menu' : 'Find', exact: true });
            const openMenu = () => menuButton().click();
            const overview = () => page.getByRole(mobile ? 'link' : 'menuitem', { name: 'Overview', exact: true });
            await openMenu();
            await overview().click();
            await expect(page).toHaveURL(/\/find$/);
            await expect(page.getByRole('heading', { level: 1 })).toHaveText('Find');

            for (const [label, path] of [
                ['Data Portal', '/doi-search'],
                ['IGSN Portal', '/igsn-search'],
            ]) {
                await openMenu();
                await expect(overview()).toHaveAttribute('aria-current', 'page');
                await page.keyboard.press('Escape');
                // The Find menu scrolls its button back into view when it returns focus,
                // which can move the page while the next link below is being clicked.
                if (!mobile) await expectFocusReturnedTo(menuButton());
                await page.getByRole('link', { name: `Explore the ${label}`, exact: true }).click();
                await expect(page).toHaveURL(new RegExp(`${path}$`));
                await expect(page.getByTestId('portal-wordmark')).toHaveText('GFZ Data Services Portal');
                await openMenu();
                await expect(overview()).not.toHaveAttribute('aria-current');
                await expect(page.getByRole(mobile ? 'link' : 'menuitem', { name: label, exact: true })).toHaveAttribute('aria-current', 'page');
                await overview().click();
                await expect(page).toHaveURL(/\/find$/);
                await expect(page.getByRole('heading', { level: 1 })).toHaveText('Find');
                if (mobile) await expect(page.getByTestId('mobile-menu')).toHaveCount(0);
            }
            if (mobile) await openMenu();
            await page.getByRole('link', { name: 'Home', exact: true }).click();
            await expect(page).toHaveURL(/\/$/);
            await expect(page.getByRole('heading', { level: 1 })).toHaveText('GFZ Data Services');
        });
    }
});

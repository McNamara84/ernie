import { expect, test } from '@playwright/test';

import { openHomepage } from '../helpers/homepage';
import { navigateWithTlsRetry } from '../helpers/navigation';

test.describe('GFZ Data Services homepage', () => {
    for (const width of [390, 1440]) {
        test(`opens the configured Home destination from DOI search at ${width}px`, async ({ page }) => {
            const externalUrl = 'https://gfz-data-services.gfz.de/';
            const localHome = process.env.PUBLIC_HOME_ENABLED !== 'false';
            const root = await page.request.get('/?utm_source=portal', { maxRedirects: 0 });
            expect(root.status()).toBe(localHome ? 200 : 302);
            if (!localHome) expect(root.headers().location).toBe(externalUrl);

            await page.setViewportSize({ width, height: 900 });
            await navigateWithTlsRetry(page, '/doi-search', { waitUntil: 'domcontentloaded' });
            const menu = page.getByRole('navigation', { name: 'Portal navigation' });
            if (width < 768) await menu.getByRole('button', { name: 'Open menu' }).click();
            const home = menu.getByRole('link', { name: 'Home', exact: true });
            const destination = localHome ? '/' : externalUrl;
            await expect(home).toHaveAttribute('href', destination);
            await page.route(externalUrl, (route) => route.fulfill({ contentType: 'text/html', body: '<title>GFZ Data Services</title>' }));
            await home.click();
            await expect(page).toHaveURL(destination);
            if (localHome) await expect(page.getByRole('heading', { name: 'Welcome to GFZ Data Services' })).toBeVisible();
        });
    }

    for (const width of [320, 390, 639, 640, 663, 664, 768, 1013, 1014, 1440, 1920]) {
        test(`keeps all 25 topics and public content usable at ${width}px`, async ({ page }, testInfo) => {
            await page.setViewportSize({ width, height: 900 });
            const response = await openHomepage(page);
            expect(response?.status()).toBe(200);
            await expect(page.getByRole('heading', { level: 1 })).toHaveText('GFZ Data Services');
            await expect(page.getByRole('heading', { name: 'Welcome to GFZ Data Services' })).toBeVisible();
            await expect(page.getByRole('article', { name: 'Welcome ELMO - our new Metadata Editor!' })).toBeVisible();
            const topics = page.getByRole('list', { name: 'Science topics' });
            await expect(topics.getByRole('link')).toHaveCount(25);
            for (const link of await topics.getByRole('link').all()) {
                await link.scrollIntoViewIfNeeded();
                await expect(link).toBeVisible();
                await expect(link).toHaveAttribute('href', /^\/doi-search\?topic=[a-z-]+$/);
                await expect
                    .poll(() => link.locator('img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0))
                    .toBe(true);
                const clipPath = await link.locator('.science-topic-hexagon').evaluate((element) => getComputedStyle(element).clipPath);
                if (width < 640) {
                    expect(clipPath).toBe('none');
                    const caption = link.locator('.science-topic-caption');
                    await expect(caption).toHaveCSS('opacity', '1');
                    expect(await caption.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
                    const bounds = await link.boundingBox();
                    expect(bounds?.width).toBeGreaterThanOrEqual(44);
                    expect(bounds?.height).toBeGreaterThanOrEqual(44);
                } else {
                    expect(clipPath).toContain('polygon');
                }
            }
            if (width < 640) {
                const rows = await topics.getByRole('link').evaluateAll((links) => links.slice(0, 3).map((link) => link.getBoundingClientRect().top));
                expect(rows[0]).toBe(rows[1]);
                expect(rows[2]).toBeGreaterThan(rows[0]);
            }
            const bounds = await topics.getByRole('link').evaluateAll((links) =>
                links.map((link) => {
                    const { x, y, width, height } = link.getBoundingClientRect();
                    return { x, y, width, height };
                }),
            );
            const rows: (typeof bounds)[] = [];
            for (const bound of bounds) {
                const previousRow = rows.at(-1);
                if (!previousRow || bound.x <= previousRow.at(-1)!.x) rows.push([bound]);
                else previousRow.push(bound);
            }
            const rowSizes = rows.map((row) => row.length);
            expect(Math.max(...rowSizes) - Math.min(...rowSizes)).toBeLessThanOrEqual(1);
            if (Math.max(...rowSizes) > 2) expect(Math.min(...rowSizes)).toBeGreaterThan(1);
            const grid = await topics.boundingBox();
            expect(grid).not.toBeNull();
            for (const row of rows) {
                const rowCenter = (row[0].x + row.at(-1)!.x + row.at(-1)!.width) / 2;
                expect(Math.abs(rowCenter - (grid!.x + grid!.width / 2))).toBeLessThanOrEqual(1);
            }
            if (width >= 640) {
                if (Math.max(...rowSizes) > 2) {
                    // All 25 topics form one continuous five-by-five honeycomb
                    // on tablets and desktops, without a detached smaller block.
                    expect(rowSizes).toEqual([5, 5, 5, 5, 5]);
                    const rowStep = rows[1][0].y - rows[0][0].y;
                    for (const [index, row] of rows.slice(1).entries()) {
                        expect(Math.abs(row[0].y - rows[index][0].y - rowStep)).toBeLessThanOrEqual(1);
                    }
                }
                // Flat-topped hexagons must remain disjoint, including where
                // consecutive rows contain different numbers of topics.
                for (const [index, first] of bounds.entries()) {
                    for (const second of bounds.slice(index + 1)) {
                        const dx = Math.abs(first.x - second.x) / first.width;
                        const dy = Math.abs(first.y - second.y) / first.height;
                        expect(dx >= 1 || dy >= 1 || 2 * dx + dy >= 2).toBe(true);
                    }
                }
            }
            await expect(page.getByRole('heading', { name: 'Services', exact: true })).toBeVisible();
            await expect(page.getByRole('heading', { name: 'Guides', exact: true })).toBeVisible();
            await expect(page.getByRole('heading', { name: 'External Links to our data', exact: true })).toBeVisible();
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
            await page.screenshot({ path: testInfo.outputPath(`homepage-${width}.png`), fullPage: true });
        });
    }

    test('reveals labels on hover and keyboard focus with reduced motion', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openHomepage(page);
        const topic = page.getByRole('link', { name: 'Atmosphere', exact: true });
        const caption = topic.locator('.science-topic-caption');
        await topic.scrollIntoViewIfNeeded();
        await expect(caption).toHaveCSS('opacity', '0');
        await topic.hover();
        await expect(caption).toHaveCSS('opacity', '1');
        expect(await caption.evaluate((element) => parseFloat(getComputedStyle(element).transitionDuration))).toBeLessThanOrEqual(0.001);
        await page.getByRole('heading', { name: 'Explore by science topic' }).hover();
        await expect(caption).toHaveCSS('opacity', '0');
        // Establish keyboard modality independently of the browser's preference
        // for including links in its default Tab cycle (notably Windows WebKit).
        await page.keyboard.press('Tab');
        await topic.focus();
        await expect(topic).toBeFocused();
        await expect(caption).toHaveCSS('opacity', '1');
        expect(await topic.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe('none');
    });

    for (const width of [390, 664, 768]) {
        test(`keeps labels visible on touch and opens a topic with one tap at ${width}px`, async ({ browser, baseURL }) => {
            const context = await browser.newContext({
                baseURL,
                ignoreHTTPSErrors: true,
                viewport: { width, height: 1024 },
                hasTouch: true,
                extraHTTPHeaders: { 'X-ERNIE-Playwright-Test': '1' },
            });
            const page = await context.newPage();
            await openHomepage(page);
            const topic = page.getByRole('link', { name: 'Scientific Drilling', exact: true });
            await topic.scrollIntoViewIfNeeded();
            await expect(topic.locator('.science-topic-caption')).toHaveCSS('opacity', '1');
            const clipPath = await topic.locator('.science-topic-hexagon').evaluate((element) => getComputedStyle(element).clipPath);
            if (width < 640) expect(clipPath).toBe('none');
            else expect(clipPath).toContain('polygon');
            for (const caption of await page.locator('.science-topic-caption').all()) {
                expect(await caption.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
            }
            await topic.tap();
            // The first portal visit also loads its lazy bundles. Use the configured
            // navigation timeout, including on Windows WebKit with a cold asset cache.
            await page.waitForURL(/\/doi-search\?topic=scientific-drilling$/);
            await page
                .getByRole('button', { name: /Filters/ })
                .first()
                .click();
            await expect(page.getByTestId('portal-topic-filter')).toContainText('Scientific Drilling');
            await context.close();
        });
    }

    test('submits encoded searches with Enter and supports a blank search', async ({ page }) => {
        await openHomepage(page);
        await page.getByRole('searchbox').fill('  Höhle & CO2 + ice  ');
        await page.getByRole('searchbox').press('Enter');
        await page.waitForURL(/\/doi-search\?/);
        expect(new URL(page.url()).searchParams.get('q')).toBe('Höhle & CO2 + ice');
        await expect(page.getByTestId('portal-wordmark')).toHaveText('GFZ Data Services Portal');
        await page.getByRole('link', { name: 'Home', exact: true }).click();
        await expect(page).toHaveURL(/\/$/);
        await page.getByRole('button', { name: 'Search', exact: true }).click();
        await expect(page).toHaveURL(/\/doi-search$/);
    });

    test('preserves and removes a topic while refining a DOI search', async ({ page }) => {
        await openHomepage(page);
        await page.getByRole('link', { name: 'Scientific Drilling', exact: true }).click();
        await page.waitForURL(/\/doi-search\?topic=scientific-drilling$/);
        await expect(page.getByTestId('portal-topic-filter')).toContainText('Scientific Drilling');
        const waitForSearchResponse = (topic: string | null) =>
            page.waitForResponse(
                (response) => {
                    const url = new URL(response.url());
                    return (
                        response.request().method() === 'GET' &&
                        url.pathname === '/doi-search' &&
                        url.searchParams.get('q') === 'core' &&
                        url.searchParams.get('topic') === topic
                    );
                },
                { timeout: 15_000 },
            );
        await page.locator('#portal-search').fill('core');
        const refinedSearchPromise = waitForSearchResponse('scientific-drilling');
        await page.locator('#portal-search').press('Enter');
        const refinedSearch = await refinedSearchPromise;
        expect(refinedSearch.status()).toBe(200);
        expect(await refinedSearch.finished()).toBeNull();
        await expect(page).toHaveURL(/q=core/);
        expect(new URL(page.url()).searchParams.get('topic')).toBe('scientific-drilling');
        await expect(page.getByTestId('portal-results-refreshing')).toHaveCount(0);
        const removedTopicPromise = waitForSearchResponse(null);
        await page.getByRole('button', { name: 'Remove topic: Scientific Drilling' }).click();
        const removedTopic = await removedTopicPromise;
        expect(removedTopic.status()).toBe(200);
        expect(await removedTopic.finished()).toBeNull();
        await expect(page.getByTestId('portal-topic-filter')).toHaveCount(0);
        expect(new URL(page.url()).searchParams.get('topic')).toBeNull();
        expect(new URL(page.url()).searchParams.get('q')).toBe('core');
    });

    test('opens ELMO in a new tab and keeps the homepage open', async ({ page, context }) => {
        await context.route('https://dataservices.gfz.de/elmo', (route) =>
            route.fulfill({ contentType: 'text/html', body: '<title>ELMO test destination</title>' }),
        );
        await openHomepage(page);
        const popupPromise = page.waitForEvent('popup');
        await page.getByRole('link', { name: /SUBMIT METADATA/ }).click();
        const popup = await popupPromise;
        await expect(popup).toHaveURL('https://dataservices.gfz.de/elmo');
        await expect(page).toHaveURL(/\/$/);
        await popup.close();
    });

    test('provides mobile navigation', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 390, height: 844 });
        await openHomepage(page);
        await page.getByRole('button', { name: 'Open menu' }).click();
        const menu = page.getByTestId('mobile-menu');
        await expect(menu.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
        await expect(menu.getByRole('link', { name: 'Data Portal' })).toHaveAttribute('href', '/doi-search');
        await expect(menu.getByRole('link', { name: 'Data Centres', exact: true })).toHaveAttribute(
            'href',
            'https://gfz-data-services.gfz.de/find/data-centres',
        );
        await expect(menu.getByRole('link', { name: 'IGSN Portal' })).toHaveAttribute('href', '/igsn-search');
        await page.getByRole('button', { name: 'Close menu' }).click();
    });
});

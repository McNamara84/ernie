import { setTimeout as delay } from 'node:timers/promises';

import { expect, test } from '@playwright/test';

// Each run owns its MySQL fixture and both IP-based limiters. See docs/testing.md.
const scenario = process.env.ERNIE_PORTAL_RATE_LIMIT_ACCEPTANCE;
test.skip(scenario !== '1' && scenario !== 'retry', 'Requires the isolated portal rate-limit fixture.');
test.use({ extraHTTPHeaders: {}, viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: 'serial', timeout: 240_000 });

test.beforeEach(async ({ baseURL, page }) => {
    expect(new URL(baseURL!).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
    await page.addInitScript(() => localStorage.setItem('portal-map-collapsed', 'true'));
});

let lastRequestAt = 0;
for (const scope of ['doi', 'igsn'] as const) {
    test(`browses twelve pages and filters after sixty page turns per minute in the ${scope} portal`, async ({ page }) => {
        test.skip(scenario !== '1', 'Requires the default list quota of 90.');
        const path = `/${scope}-search`;
        const results = page.getByTestId('portal-results-list');
        const titles = results.getByTestId('portal-result-title');
        const countStatuses: number[] = [];
        const listStatuses: number[] = [];
        page.on('response', (response) => {
            const pathname = new URL(response.url()).pathname;
            if (pathname === path) listStatuses.push(response.status());
            if (pathname === `${path}/count`) countStatuses.push(response.status());
        });
        await delay(Math.max(0, lastRequestAt + 61_000 - Date.now()));
        const initial = await page.goto(path);
        expect(initial?.headers()['x-ratelimit-limit']).toBe('90');
        expect(initial?.headers()['x-ratelimit-remaining']).toBe('89');
        await expect(results).toContainText('Showing 1-20 of 240 results');
        let current = 1;
        let direction = 1;
        async function turnPage() {
            if (current === 12) direction = -1;
            if (current === 1) direction = 1;
            current += direction;
            const [response] = await Promise.all([
                page.waitForResponse((response) => {
                    const target = new URL(response.url());
                    return target.pathname === path && target.searchParams.get('page') === String(current);
                }),
                results.getByRole('button', { name: direction === 1 ? 'Next' : 'Previous', exact: true }).click(),
            ]);
            expect(response.status()).toBe(200);
            await expect(results.locator('[aria-current="page"]')).toHaveText(String(current));
            const first = 240 - (current - 1) * 20;
            await expect(titles.first()).toHaveText(`Basalt ${scope.toUpperCase()} ${String(first).padStart(3, '0')}`);
        }

        for (const [turns, interval] of [
            [22, scope === 'doi' ? 800 : 2000],
            [60, 1000],
        ]) {
            const start = Date.now();
            for (let i = 0; i < turns; i++) {
                await delay(Math.max(0, start + i * interval - Date.now()));
                await turnPage();
            }
            expect(Date.now() - start).toBeLessThan(turns * interval + 5000);
        }
        await page.getByRole('combobox', { name: 'Search' }).fill('Basalt');
        await page.getByRole('button', { name: 'Search', exact: true }).click();
        await expect(results).toContainText('Showing 1-20 of 120 results');
        await expect(titles).toHaveCount(20);
        expect(await titles.allTextContents()).toEqual(Array.from({ length: 20 }, (_, i) => `Basalt ${scope.toUpperCase()} ${240 - 2 * i}`));
        expect(new URL(page.url()).searchParams.get('q')).toBe('Basalt');
        expect(listStatuses).toEqual(Array(84).fill(200));
        expect(countStatuses.length).toBeGreaterThanOrEqual(2);
        expect(new Set(countStatuses)).toEqual(new Set([200]));
        lastRequestAt = Date.now();
    });
}

test('recovers the requested filtered page after a real Laravel 429', async ({ page }) => {
    test.skip(scenario !== 'retry', 'Requires a list quota of two in the isolated app.');
    const initial = await page.goto('/igsn-search?q=Basalt');
    expect(initial?.headers()['x-ratelimit-limit']).toBe('2');
    const results = page.getByTestId('portal-results-list');
    await expect(results).toContainText('Showing 1-20 of 120 results');
    const next = results.getByRole('button', { name: 'Next', exact: true });
    await next.click();
    await expect(results).toContainText('Showing 21-40 of 120 results');
    const previousUrl = page.url();
    const thirdPage = (url: URL) => url.pathname === '/igsn-search' && url.searchParams.get('page') === '3' && url.searchParams.get('q') === 'Basalt';
    const [blocked] = await Promise.all([page.waitForResponse((response) => thirdPage(new URL(response.url()))), next.click()]);
    expect(blocked.status()).toBe(429);
    const wait = Number(blocked.headers()['retry-after']);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(60);
    await expect(page.getByRole('alert').filter({ hasText: 'Too many requests' })).toBeVisible();
    const retry = page.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeDisabled();
    await expect(retry).toBeEnabled({ timeout: wait * 1000 + 5000 });
    await expect(page).toHaveURL(previousUrl);
    await expect(results.getByTestId('portal-result-title').first()).toHaveText('Basalt IGSN 200');
    const [retried] = await Promise.all([page.waitForResponse((response) => thirdPage(new URL(response.url()))), retry.click()]);
    expect(retried.status()).toBe(200);
    await expect(page).toHaveURL(thirdPage);
    await expect(results).toContainText('Showing 41-60 of 120 results');
    await expect(results.getByTestId('portal-result-title').first()).toHaveText('Basalt IGSN 160');
    await expect(retry).toHaveCount(0);
});

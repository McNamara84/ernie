import { expect, type Locator, type Page, type Response, test } from '@playwright/test';

import { TEST_USER_EMAIL, TEST_USER_PASSWORD } from '../constants';
import { LoginPage } from '../helpers/page-objects/LoginPage';

const pageSizeCookie = 'igsns_page_size';
const pageSizeStorageKey = 'ernie.igsns.page-size.v1';
const listPageSize = (page: Page) => page.getByRole('combobox', { name: 'Rows per page' });

async function choosePageSize(page: Page, selector: Locator, size: string) {
    await selector.click();
    await page.getByRole('option', { name: size, exact: true }).click();
}

async function expectDocumentPageSize(response: Response | null, size: number) {
    expect(response?.ok()).toBe(true);
    const body = await response!.text();
    const initialPage = body.match(/<script\b[^>]*data-page="app"[^>]*>([\s\S]*?)<\/script>/)?.[1];
    expect(initialPage, 'IGSN document contains the initial Inertia page').toBeDefined();
    expect(JSON.parse(initialPage ?? '{}')).toMatchObject({
        component: 'igsns/index',
        props: { pagination: { per_page: size } },
    });
}

async function holdPageSizeRequest(page: Page, pageSize: string) {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await page.route(
        (url) => url.pathname === '/igsns' && url.searchParams.get('per_page') === pageSize,
        async (route) => {
            if (route.request().isNavigationRequest()) {
                await route.continue();
                return;
            }

            started.resolve();
            await release.promise;
            await route.abort().catch(() => undefined);
        },
    );
    return { started: started.promise, release: release.resolve };
}

test.describe('IGSN page size', () => {
    test.beforeEach(async ({ page }) => {
        const login = new LoginPage(page);
        await login.goto();
        await login.loginAndWaitForDashboard(TEST_USER_EMAIL, TEST_USER_PASSWORD);
    });

    test('opens the list and hierarchy with the saved size in the first response', async ({ page, context }) => {
        await expectDocumentPageSize(await page.goto('/igsns'), 100);
        const size = listPageSize(page);
        await choosePageSize(page, size, '1000');
        await expect(size).toHaveText('1000');
        await expect(page).toHaveURL((url) => url.searchParams.get('per_page') === '1000');

        expect((await context.cookies(page.url())).find(({ name }) => name === pageSizeCookie)).toMatchObject({
            value: '1000',
            path: '/igsns',
            sameSite: 'Lax',
            secure: new URL(page.url()).protocol === 'https:',
        });

        await expectDocumentPageSize(await page.reload(), 1000);
        await expectDocumentPageSize(await page.goto('/igsns'), 1000);
        await expect(size).toHaveText('1000');
        await expectDocumentPageSize(await page.goto('/igsns?view=hierarchy'), 1000);
        await expect(page.getByRole('combobox', { name: 'Top-level samples per page' })).toHaveText('1000');

        await expectDocumentPageSize(await page.goto('/igsns?per_page=10'), 10);
        await expect(size).toHaveText('10');
        await page.goto('/dashboard');
        await page.getByRole('link', { name: 'IGSNs List' }).click();
        await expect(size).toHaveText('1000');
    });

    test('reloads a pending size change on the first page with the same search and sort', async ({ page }) => {
        await page.goto('/igsns?view=hierarchy&search=playwright&sort=id&direction=asc&page=2&per_page=100');
        const size = page.getByRole('combobox', { name: 'Matches per page' });
        const request = await holdPageSizeRequest(page, '10');

        try {
            await choosePageSize(page, size, '10');
            await request.started;
            await expect(page).toHaveURL(
                (url) =>
                    url.searchParams.get('per_page') === '10' &&
                    url.searchParams.get('view') === 'hierarchy' &&
                    url.searchParams.get('search') === 'playwright' &&
                    url.searchParams.get('sort') === 'id' &&
                    url.searchParams.get('direction') === 'asc' &&
                    !url.searchParams.has('page'),
            );
            await expect(size).toBeDisabled();
            await expectDocumentPageSize(await page.reload(), 10);
            await expect(size).toHaveText('10');
            await expect(page.getByText(/^Page 1\b/)).toBeVisible();
        } finally {
            request.release();
        }
    });

    test('refetches the rows after Back and Forward during a pending size change', async ({ page }) => {
        await page.getByRole('link', { name: 'IGSNs List' }).click();
        const size = listPageSize(page);
        await expect(size).toHaveText('100');
        const request = await holdPageSizeRequest(page, '10');
        const restoredResponses: Response[] = [];
        page.on('response', (response) => {
            const url = new URL(response.url());
            if (response.request().isNavigationRequest() && url.pathname === '/igsns' && url.searchParams.get('per_page') === '10') {
                restoredResponses.push(response);
            }
        });

        try {
            await choosePageSize(page, size, '10');
            await request.started;
            await expect(page).toHaveURL((url) => url.searchParams.get('per_page') === '10');
            await expect(size).toBeDisabled();

            await page.goBack();
            await expect(page).toHaveURL('/dashboard');
            await expect(size).toHaveCount(0);

            await page.goForward();
            await expect(page).toHaveURL((url) => url.pathname === '/igsns' && url.searchParams.get('per_page') === '10');
            await expect(size).toHaveText('10');
            expect(restoredResponses).toHaveLength(1);
            await expectDocumentPageSize(restoredResponses[0], 10);
        } finally {
            request.release();
        }
    });

    test('restores the URL and saved size on failure and allows a retry', async ({ page, context }) => {
        await page.goto('/igsns?sort=id');
        const size = listPageSize(page);
        await page.route(
            (url) => url.pathname === '/igsns' && url.searchParams.get('per_page') === '10',
            (route) => route.fulfill({ status: 503, contentType: 'text/plain', body: 'Temporarily unavailable' }),
            { times: 1 },
        );

        await choosePageSize(page, size, '10');
        await expect(page.getByText('Unable to change the IGSN page size. Please try again.')).toBeVisible();
        await expect(page).toHaveURL((url) => url.search === '?sort=id&per_page=100');
        await expect(size).toHaveText('100');
        await expect(size).toBeEnabled();
        await expectDocumentPageSize(await page.reload(), 100);
        await expectDocumentPageSize(await page.goto('/igsns'), 100);
        await expect(size).toHaveText('100');
        expect((await context.cookies(page.url())).find(({ name }) => name === pageSizeCookie)).toBeUndefined();
        expect(await page.evaluate((key) => localStorage.getItem(key), pageSizeStorageKey)).toBeNull();

        await choosePageSize(page, size, '10');
        await expect(size).toHaveText('10');
    });

    test('keeps the cookie preference when writing to local storage fails', async ({ page }) => {
        await page.addInitScript((storageKey) => {
            const setItem = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, value) {
                if (key === storageKey && this === localStorage) {
                    throw new DOMException('Storage write blocked', 'SecurityError');
                }
                return setItem.call(this, key, value);
            };
        }, pageSizeStorageKey);
        await page.goto('/igsns');
        const size = listPageSize(page);
        await choosePageSize(page, size, '10');
        await expect(size).toHaveText('10');
        expect(await page.evaluate((key) => localStorage.getItem(key), pageSizeStorageKey)).toBeNull();

        await expectDocumentPageSize(await page.goto('/igsns'), 10);
        await expect(size).toHaveText('10');
    });

    test('migrates a local storage preference for future document loads', async ({ page }) => {
        await page.evaluate((key) => localStorage.setItem(key, '10'), pageSizeStorageKey);
        await expectDocumentPageSize(await page.goto('/igsns'), 100);
        await expect(listPageSize(page)).toHaveText('10');

        await expectDocumentPageSize(await page.goto('/igsns'), 10);
    });
});

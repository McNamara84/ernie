import { expect, type Page, test } from '@playwright/test';

import { TEST_USER_EMAIL, TEST_USER_PASSWORD } from '../constants';
import { ResourcesPage } from '../helpers/page-objects/ResourcesPage';

const SEEDED_RESOURCE_DOI = '10.1234/playwright-published';
const EDITOR_RELOAD_MODAL_MARKER = '__playwrightEditorReloadModalSeen';
const CONTROLLED_VOCABULARY_LABELS = [
    'Science Keywords',
    'Platforms',
    'Instruments',
    'MSL Vocabulary',
    'Chronostratigraphy',
    'GEMET',
    'Analytical Methods',
    'EuroSciVoc',
    'Simple Lithology',
] as const;

function waitForAccordionPreferenceUpdate(page: Page) {
    return page.waitForResponse((response) => {
        const url = new URL(response.url());

        return response.request().method() === 'PUT' && url.pathname === '/settings/curation-accordion';
    });
}

async function gotoWithLocalTlsRetry(page: Page, url: string) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
            await page.goto(url, { waitUntil: 'domcontentloaded' });
            return;
        } catch (error) {
            if (attempt === 2) {
                throw error;
            }
        }
    }
}

// Editor Form Basic Tests
// Critical editor functionality is covered by xml-upload tests.
// These tests just verify basic form accessibility.

test.describe('Editor Form', () => {
    test('editor page requires authentication', async ({ page }) => {
        // Try to access editor without login
        await gotoWithLocalTlsRetry(page, '/editor');

        // Should redirect to login
        await expect(page).toHaveURL(/\/login/);
    });

    test('editor page is accessible after login', async ({ page }) => {
        // Login first
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await page.waitForURL(/\/dashboard/, { timeout: 15000 });

        // Navigate to editor
        await page.goto('/editor');

        // Should be accessible (even if empty without XML upload)
        await expect(page).toHaveURL(/\/editor/);
    });

    test('warns before reloading or closing unsaved editor changes', async ({ page }) => {
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

        await gotoWithLocalTlsRetry(page, '/editor');
        const titleInput = page.getByTestId('main-title-input');
        await expect(titleInput).toBeVisible();
        await titleInput.fill('Unsaved title before reload');

        const dialogPromise = page.waitForEvent('dialog');
        const reloadPromise = page.evaluate(() => window.location.reload());
        const dialog = await dialogPromise;
        expect(dialog.type()).toBe('beforeunload');
        await dialog.dismiss();
        await reloadPromise;

        await expect(page).toHaveURL(/\/editor$/);
        await expect(titleInput).toHaveValue('Unsaved title before reload');

        const closeDialogPromise = page.waitForEvent('dialog');
        const closePromise = page.close({ runBeforeUnload: true });
        const closeDialog = await closeDialogPromise;
        expect(closeDialog.type()).toBe('beforeunload');
        await closeDialog.dismiss();
        await closePromise;
        expect(page.isClosed()).toBe(false);
    });

    test('requires confirmation before following an internal link with unsaved changes', async ({ page }) => {
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

        await gotoWithLocalTlsRetry(page, '/editor');
        const titleInput = page.getByTestId('main-title-input');
        await expect(titleInput).toBeVisible();
        await titleInput.fill('Unsaved title before leaving');
        const resourcesLink = page.getByRole('link', { name: 'Resources List' });

        const cancelDialogPromise = page.waitForEvent('dialog');
        const cancelClickPromise = resourcesLink.click();
        const cancelDialog = await cancelDialogPromise;
        expect(cancelDialog.type()).toBe('confirm');
        expect(cancelDialog.message()).toContain('unsaved changes');
        await cancelDialog.dismiss();
        await cancelClickPromise;
        await expect(page).toHaveURL(/\/editor$/);
        await expect(titleInput).toHaveValue('Unsaved title before leaving');

        const acceptedDialogTypes: string[] = [];
        page.on('dialog', async (dialog) => {
            acceptedDialogTypes.push(dialog.type());
            await dialog.accept();
        });
        await resourcesLink.click();
        await expect(page).toHaveURL(/\/resources$/);
        expect(acceptedDialogTypes).toEqual(['confirm']);
    });

    test('cancels POST logout when unsaved editor changes are kept', async ({ page }) => {
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

        await gotoWithLocalTlsRetry(page, '/editor');
        const titleInput = page.getByTestId('main-title-input');
        await expect(titleInput).toBeVisible();
        await titleInput.fill('Unsaved title before logout');
        const userMenu = page.getByRole('button', { name: /Test User/ });
        const logoutItem = page.getByRole('menuitem', { name: 'Log out' });
        const logoutRequests: string[] = [];
        page.on('request', (request) => {
            if (request.method() === 'POST' && new URL(request.url()).pathname === '/logout') logoutRequests.push(request.url());
        });

        await userMenu.click();
        const cancelDialogPromise = page.waitForEvent('dialog');
        const cancelClickPromise = logoutItem.click();
        const cancelDialog = await cancelDialogPromise;
        expect(cancelDialog.type()).toBe('confirm');
        await cancelDialog.dismiss();
        await cancelClickPromise;
        await expect(page).toHaveURL(/\/editor$/);
        await expect(titleInput).toHaveValue('Unsaved title before logout');
        expect(logoutRequests).toHaveLength(0);
    });

    test('keeps a saved draft in the editor and reloads the same resource', async ({ page }) => {
        test.setTimeout(150_000);
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

        await gotoWithLocalTlsRetry(page, '/editor');
        const titleInput = page.getByTestId('main-title-input');
        const draftButton = page.getByTestId('save-draft-button');
        const title = `Issue 1370 draft ${Date.now()}`;
        await expect(titleInput).toBeVisible({ timeout: 30_000 });
        await titleInput.fill(title);
        const originalTitleInput = await titleInput.elementHandle();
        const initialTabCount = page.context().pages().length;
        const resourceEditorGets: string[] = [];
        page.on('request', (request) => {
            if (
                request.method() === 'GET' &&
                new URL(request.url()).pathname === '/editor' &&
                new URL(request.url()).searchParams.has('resourceId')
            ) {
                resourceEditorGets.push(request.url());
            }
        });

        const firstSavePromise = page.waitForResponse(
            (response) => response.url().endsWith('/editor/resources/draft') && response.request().method() === 'POST',
        );
        await draftButton.click();
        const firstSave = await firstSavePromise;
        expect(firstSave.status()).toBe(201);
        const saved = (await firstSave.json()) as { resource: { id: number } };
        await expect(page).toHaveURL(new RegExp(`/editor\\?resourceId=${saved.resource.id}$`));
        await expect(titleInput).toHaveValue(title);
        expect(await originalTitleInput?.evaluate((element) => element.isConnected)).toBe(true);
        expect(resourceEditorGets).toEqual([]);
        expect(page.context().pages()).toHaveLength(initialTabCount);

        await titleInput.fill(`${title} revised`);
        const secondSavePromise = page.waitForResponse(
            (response) => response.url().endsWith('/editor/resources/draft') && response.request().method() === 'POST',
        );
        await draftButton.click();
        const secondSave = await secondSavePromise;
        expect(secondSave.status()).toBe(200);
        expect(secondSave.request().postDataJSON().resourceId).toBe(saved.resource.id);
        await expect(page).toHaveURL(new RegExp(`/editor\\?resourceId=${saved.resource.id}$`));
        expect(resourceEditorGets).toEqual([]);

        await page.getByRole('link', { name: 'Resources List' }).click();
        await expect(page).toHaveURL(/\/resources$/);
        const restoredEditorLoad = page.waitForRequest(
            (request) =>
                request.method() === 'GET' &&
                request.isNavigationRequest() &&
                new URL(request.url()).pathname === '/editor' &&
                new URL(request.url()).searchParams.get('resourceId') === String(saved.resource.id),
        );
        await page.goBack();
        await restoredEditorLoad;
        await expect(page).toHaveURL(new RegExp(`/editor\\?resourceId=${saved.resource.id}$`));
        await expect(titleInput).toHaveValue(`${title} revised`, { timeout: 60_000 });

        await page.reload();
        await expect(page.getByTestId('main-title-input')).toHaveValue(`${title} revised`, { timeout: 60_000 });
    });

    test('moves a Contact Person to a separate author card and keeps it after reload', async ({ page }) => {
        test.setTimeout(120_000);
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

        const title = `Make Author test ${Date.now()}`;
        const query = new URLSearchParams({
            'titles[0][title]': title,
            'titles[0][titleType]': 'main-title',
            'authors[0][type]': 'person',
            'authors[0][firstName]': 'Ada',
            'authors[0][lastName]': 'Promotion',
            'contributors[0][type]': 'person',
            'contributors[0][firstName]': 'Ada',
            'contributors[0][lastName]': 'Promotion',
            'contributors[0][roles][0]': 'Contact Person',
            'contributors[0][roles][1]': 'Data Collector',
            'contributors[0][email]': 'promoted@example.org',
            'contributors[0][website]': 'https://example.org/promoted',
        });
        await gotoWithLocalTlsRetry(page, `/editor?${query}`);

        const expand = async (label: string) => {
            const trigger = page.getByRole('button', { name: new RegExp(`^${label}`) }).and(page.locator('[data-slot="accordion-trigger"]'));
            await expect(trigger).toBeVisible({ timeout: 30_000 });
            if ((await trigger.getAttribute('aria-expanded')) === 'false') await trigger.click();
        };
        await expand('Contributors');
        const makeAuthor = page.getByRole('button', { name: 'Make Author' });
        const dialog = page.getByRole('dialog', { name: 'Make Author' });
        await makeAuthor.click();
        await expect(dialog.getByRole('listitem')).toHaveText('Data Collector');
        await dialog.getByRole('button', { name: 'No' }).click();
        await expect(makeAuthor).toBeFocused();
        await expect(page.getByRole('region', { name: 'Contributor 1' }).getByRole('textbox', { name: /Last name/i })).toHaveValue('Promotion');

        await makeAuthor.click();
        await dialog.getByRole('button', { name: 'Yes' }).click();
        await expect(page.getByRole('heading', { name: 'Author 2' })).toBeFocused();
        const save = page.waitForResponse((response) => response.url().endsWith('/editor/resources/draft') && response.request().method() === 'POST');
        await page.getByTestId('save-draft-button').click();
        const response = await save;
        expect(response.status()).toBe(201);
        const saved = (await response.json()) as { resource: { id: number } };
        await expect(page).toHaveURL(new RegExp(`/editor\\?resourceId=${saved.resource.id}$`));

        await page.reload();
        await expand('Authors');
        await expand('Contributors');
        await expect(page.getByTestId('contributors-empty-state')).toBeVisible();
        const original = page.getByRole('region', { name: 'Author 1' });
        const promoted = page.getByRole('region', { name: 'Author 2' });
        await expect(original.getByRole('checkbox', { name: /Contact Person/i })).not.toBeChecked();
        await expect(promoted.getByRole('checkbox', { name: /Contact Person/i })).toBeChecked();
        await expect(promoted.getByRole('textbox', { name: 'Email address' })).toHaveValue('promoted@example.org');
        await expect(promoted.getByRole('textbox', { name: 'Website' })).toHaveValue('https://example.org/promoted');
    });

    test('opens action guidance separately and preserves unsaved editor input', async ({ page }) => {
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

        await gotoWithLocalTlsRetry(page, '/editor');
        const titleInput = page.getByTestId('main-title-input');
        await expect(titleInput).toBeVisible();
        await titleInput.fill('Unsaved metadata before opening help');

        const helpLink = page.getByTestId('editor-floating-actions').getByRole('link', {
            name: 'Details (opens in a new tab)',
        });
        const popupPromise = page.waitForEvent('popup');
        await helpLink.click();
        const docsPage = await popupPromise;

        await expect(docsPage.locator('#editor-validate')).toBeVisible();
        await expect(docsPage).toHaveURL(
            (url) => url.pathname === '/docs' && url.searchParams.get('tab') === 'datasets' && url.searchParams.get('section') === 'editor-validate',
        );
        await expect(page).toHaveURL(/\/editor/);
        await expect(titleInput).toHaveValue('Unsaved metadata before opening help');
        await docsPage.close();
    });

    test('keeps resource information fields in complete responsive rows', async ({ page }) => {
        await page.setViewportSize({ width: 1600, height: 900 });
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

        await gotoWithLocalTlsRetry(page, '/editor');
        const grid = page.getByTestId('resource-information-fields-grid');
        await expect(grid).toBeVisible({ timeout: 30_000 });

        const communitySelect = page.getByTestId('community-select');
        await communitySelect.click();
        const communityMenu = page.locator('[data-slot="popover-content"]').filter({ has: page.getByRole('listbox') });
        await expect(communityMenu).toHaveCSS('width', await communitySelect.evaluate((element) => getComputedStyle(element).width));
        await page.getByRole('option', { name: 'DEKORP - German Continental Seismic Reflection Program', exact: true }).click();
        await expect(communitySelect).toContainText('DEKORP - German Continental Seismic Reflection Program');

        const readLayout = () =>
            grid.evaluate((element) => {
                const selectors = {
                    doi: '#doi',
                    year: '#year',
                    resourceType: '[data-testid="resource-type-select"]',
                    accessLevel: '[data-testid="access-level-select"]',
                    community: '[data-testid="community-select"]',
                    version: '#version',
                    language: '[data-testid="language-select"]',
                } as const;
                const toBounds = (target: Element) => {
                    const rect = target.getBoundingClientRect();

                    return {
                        left: rect.left,
                        right: rect.right,
                        top: rect.top,
                        bottom: rect.bottom,
                    };
                };
                const fields = Object.fromEntries(
                    Object.entries(selectors).map(([name, selector]) => {
                        const field = element.querySelector(selector)?.parentElement;

                        if (!field) {
                            throw new Error(`Resource information field not found: ${name}`);
                        }

                        return [name, toBounds(field)];
                    }),
                );

                return {
                    grid: toBounds(element),
                    fields,
                    gridClientWidth: element.clientWidth,
                    gridScrollWidth: element.scrollWidth,
                    documentWidth: document.documentElement.scrollWidth,
                    viewportWidth: window.innerWidth,
                };
            });

        type Layout = Awaited<ReturnType<typeof readLayout>>;
        type FieldName = keyof Layout['fields'];
        const tolerance = 2;
        const expectSameRow = (layout: Layout, names: FieldName[]) => {
            const firstTop = layout.fields[names[0]].top;

            for (const name of names.slice(1)) {
                expect(Math.abs(layout.fields[name].top - firstTop), `${name} should share a row with ${names[0]}`).toBeLessThanOrEqual(tolerance);
            }
        };
        const expectTouchesGridEdges = (layout: Layout, first: FieldName, last: FieldName) => {
            expect(Math.abs(layout.fields[first].left - layout.grid.left), `${first} should start at the grid's left edge`).toBeLessThanOrEqual(
                tolerance,
            );
            expect(Math.abs(layout.fields[last].right - layout.grid.right), `${last} should end at the grid's right edge`).toBeLessThanOrEqual(
                tolerance,
            );
        };
        const expectNoHorizontalOverflow = (layout: Layout) => {
            expect(layout.gridScrollWidth).toBeLessThanOrEqual(layout.gridClientWidth);
            expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);
        };

        const fieldOrder: FieldName[] = ['doi', 'year', 'resourceType', 'accessLevel', 'community', 'version', 'language'];

        const wideLayout = await readLayout();
        expectSameRow(wideLayout, fieldOrder);
        expectTouchesGridEdges(wideLayout, 'doi', 'language');
        for (let index = 1; index < fieldOrder.length; index += 1) {
            expect(wideLayout.fields[fieldOrder[index - 1]].right).toBeLessThan(wideLayout.fields[fieldOrder[index]].left);
        }
        expectNoHorizontalOverflow(wideLayout);

        await page.setViewportSize({ width: 1280, height: 900 });
        const mediumLayout = await readLayout();
        expectSameRow(mediumLayout, ['doi', 'year', 'resourceType', 'accessLevel']);
        expectSameRow(mediumLayout, ['community', 'version', 'language']);
        expect(mediumLayout.fields.community.top).toBeGreaterThan(mediumLayout.fields.doi.bottom);
        expectTouchesGridEdges(mediumLayout, 'doi', 'accessLevel');
        expectTouchesGridEdges(mediumLayout, 'community', 'language');
        expectNoHorizontalOverflow(mediumLayout);

        await page.setViewportSize({ width: 393, height: 852 });
        const smallLayout = await readLayout();
        expectTouchesGridEdges(smallLayout, 'doi', 'doi');
        for (let index = 1; index < fieldOrder.length; index += 1) {
            const previous = smallLayout.fields[fieldOrder[index - 1]];
            const current = smallLayout.fields[fieldOrder[index]];

            expect(current.top).toBeGreaterThan(previous.bottom);
            expect(Math.abs(current.left - smallLayout.grid.left)).toBeLessThanOrEqual(tolerance);
            expect(Math.abs(current.right - smallLayout.grid.right)).toBeLessThanOrEqual(tolerance);
        }
        expectNoHorizontalOverflow(smallLayout);
    });

    test('keeps controlled vocabulary tabs readable at every responsive layout', async ({ page }) => {
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

        await page.route('**/api/v1/vocabularies/thesauri-availability', async (route) => {
            await route.fulfill({
                json: {
                    science_keywords: { available: true },
                    platforms: { available: true },
                    instruments: { available: true },
                    chronostratigraphy: { available: true },
                    gemet: { available: true },
                    analytical_methods: { available: true },
                    euroscivoc: { available: true },
                    msl_laboratories: { available: true },
                    simple_lithology: { available: true },
                },
            });
        });

        await page.route(/^https?:\/\/[^/]+\/vocabularies\/[^/?]+(?:\?.*)?$/, async (route) => {
            const pathname = new URL(route.request().url()).pathname;

            await route.fulfill({ json: pathname === '/vocabularies/msl' ? [] : { data: [] } });
        });

        await gotoWithLocalTlsRetry(page, '/editor');
        await expect(page.getByTestId('resource-info-section')).toBeVisible({ timeout: 30_000 });

        const freeKeywordsTrigger = page.locator('[data-slot="accordion-trigger"]', { hasText: 'Free Keywords' });
        if ((await freeKeywordsTrigger.getAttribute('aria-expanded')) !== 'true') {
            await freeKeywordsTrigger.click();
        }

        const freeKeywordsInput = page.getByTestId('free-keywords-tagify').locator('.tagify__input');
        await freeKeywordsInput.fill('EPOS');
        await freeKeywordsInput.press('Enter');
        await expect(page.getByTestId('free-keywords-tagify').locator('.tagify__tag-text').first()).toContainText('EPOS');

        const controlledVocabulariesTrigger = page.locator('[data-slot="accordion-trigger"]', {
            hasText: 'Controlled Vocabularies',
        });
        if ((await controlledVocabulariesTrigger.getAttribute('aria-expanded')) !== 'true') {
            await controlledVocabulariesTrigger.click();
        }

        const tabList = page.getByRole('tablist', { name: 'Controlled vocabularies' });
        await expect(tabList).toBeVisible();
        const tabs = tabList.getByRole('tab');
        await expect(tabs).toHaveCount(CONTROLLED_VOCABULARY_LABELS.length);
        await tabList.getByRole('tab', { name: 'Science Keywords', exact: true }).click();

        for (const label of CONTROLLED_VOCABULARY_LABELS) {
            await expect(tabList.getByRole('tab', { name: label, exact: true })).toHaveAccessibleName(label);
        }

        const readLayout = () =>
            tabList.evaluate((list) => {
                const tabElements = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
                const listRect = list.getBoundingClientRect();
                const visibleContent = tabElements.map((tab) => {
                    const parts = [
                        tab.querySelector<HTMLElement>('.controlled-vocabulary-tab-icon'),
                        tab.querySelector<HTMLElement>('.controlled-vocabulary-tab-label'),
                    ].filter((part): part is HTMLElement => part !== null && getComputedStyle(part).display !== 'none');
                    const partRects = parts.map((part) => part.getBoundingClientRect());

                    return {
                        label: tab.getAttribute('aria-label') ?? '',
                        left: Math.min(...partRects.map((rect) => rect.left)),
                        right: Math.max(...partRects.map((rect) => rect.right)),
                        top: Math.min(...partRects.map((rect) => rect.top)),
                        bottom: Math.max(...partRects.map((rect) => rect.bottom)),
                        visibleLabel: getComputedStyle(tab.querySelector<HTMLElement>('.controlled-vocabulary-tab-label')!).display !== 'none',
                        visibleIcon: getComputedStyle(tab.querySelector<HTMLElement>('.controlled-vocabulary-tab-icon')!).display !== 'none',
                    };
                });
                const overlaps: string[] = [];

                for (let index = 0; index < visibleContent.length; index += 1) {
                    for (let nextIndex = index + 1; nextIndex < visibleContent.length; nextIndex += 1) {
                        const current = visibleContent[index];
                        const next = visibleContent[nextIndex];
                        const overlapsHorizontally = current.left < next.right - 0.5 && next.left < current.right - 0.5;
                        const overlapsVertically = current.top < next.bottom - 0.5 && next.top < current.bottom - 0.5;

                        if (overlapsHorizontally && overlapsVertically) {
                            overlaps.push(`${current.label} -> ${next.label}`);
                        }
                    }
                }

                const activeLabel = document.querySelector<HTMLElement>('.controlled-vocabulary-active-label');
                const activeLabelVisible = activeLabel !== null && getComputedStyle(activeLabel).display !== 'none';

                return {
                    viewportWidth: window.innerWidth,
                    documentWidth: document.documentElement.scrollWidth,
                    listClientWidth: list.clientWidth,
                    listScrollWidth: list.scrollWidth,
                    clippedContent: visibleContent
                        .filter((content) => content.left < listRect.left - 0.5 || content.right > listRect.right + 0.5)
                        .map((content) => content.label),
                    overlaps,
                    visibleIcons: visibleContent.filter((content) => content.visibleIcon).map((content) => content.label),
                    visibleLabels: visibleContent.filter((content) => content.visibleLabel).map((content) => content.label),
                    activeLabelVisible,
                    activeLabelText: activeLabelVisible ? (activeLabel?.textContent?.trim() ?? '') : '',
                };
            });

        const viewports = [
            { width: 1607, height: 900, mode: 'wide' },
            { width: 948, height: 700, mode: 'compact' },
            { width: 768, height: 700, mode: 'narrow' },
            { width: 393, height: 852, mode: 'narrow' },
            { width: 320, height: 568, mode: 'narrow' },
        ] as const;

        for (const viewport of viewports) {
            await page.setViewportSize({ width: viewport.width, height: viewport.height });
            const layout = await readLayout();

            expect(layout.overlaps, `${viewport.width}px tab content overlaps`).toEqual([]);
            expect(layout.clippedContent, `${viewport.width}px tab content is clipped`).toEqual([]);
            expect(layout.listScrollWidth, `${viewport.width}px tab list scroll width`).toBeLessThanOrEqual(layout.listClientWidth);
            expect(layout.documentWidth, `${viewport.width}px document width`).toBeLessThanOrEqual(layout.viewportWidth);

            if (viewport.mode === 'wide') {
                expect(layout.visibleLabels).toEqual(CONTROLLED_VOCABULARY_LABELS);
                expect(layout.visibleIcons).toEqual([]);
                expect(layout.activeLabelVisible).toBe(false);
            } else if (viewport.mode === 'compact') {
                expect(layout.visibleLabels).toEqual(['Science Keywords']);
                expect(layout.visibleIcons).toEqual(CONTROLLED_VOCABULARY_LABELS);
                expect(layout.activeLabelVisible).toBe(false);
            } else {
                expect(layout.visibleLabels).toEqual([]);
                expect(layout.visibleIcons).toEqual(CONTROLLED_VOCABULARY_LABELS);
                expect(layout.activeLabelVisible).toBe(true);
                expect(layout.activeLabelText).toBe('Science Keywords');
            }
        }

        await page.setViewportSize({ width: 948, height: 700 });
        const scienceTab = tabList.getByRole('tab', { name: 'Science Keywords', exact: true });
        const platformsTab = tabList.getByRole('tab', { name: 'Platforms', exact: true });
        const analyticalMethodsTab = tabList.getByRole('tab', { name: 'Analytical Methods', exact: true });

        await expect(platformsTab).toHaveAttribute('title', 'Platforms');

        await analyticalMethodsTab.click();
        await expect(analyticalMethodsTab).toHaveAttribute('aria-selected', 'true');
        expect((await readLayout()).visibleLabels).toEqual(['Analytical Methods']);

        await scienceTab.focus();
        await page.keyboard.press('ArrowRight');
        await expect(platformsTab).toHaveAttribute('aria-selected', 'true');
        expect((await readLayout()).visibleLabels).toEqual(['Platforms']);

        await page.setViewportSize({ width: 393, height: 852 });
        await analyticalMethodsTab.click();
        await expect(page.getByTestId('controlled-vocabulary-active-label')).toContainText('Analytical Methods');

        await page.evaluate(() => document.documentElement.classList.add('font-large'));
        for (const viewport of [
            { width: 948, height: 700 },
            { width: 393, height: 852 },
            { width: 320, height: 568 },
        ]) {
            await page.setViewportSize(viewport);
            const layout = await readLayout();

            expect(layout.overlaps, `${viewport.width}px large-font tab content overlaps`).toEqual([]);
            expect(layout.clippedContent, `${viewport.width}px large-font tab content is clipped`).toEqual([]);
            expect(layout.listScrollWidth, `${viewport.width}px large-font tab list scroll width`).toBeLessThanOrEqual(layout.listClientWidth);
        }
    });

    test('downloading the Related Work CSV example does not validate or submit the editor form', async ({ page }) => {
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

        await gotoWithLocalTlsRetry(page, '/editor');
        await expect(page.getByTestId('resource-info-section')).toBeVisible({ timeout: 30_000 });

        const relatedWorkSection = page.getByTestId('related-work-section');
        const relatedWorkTrigger = page.getByTestId('related-work-accordion-trigger');
        await expect(relatedWorkSection).toBeVisible();

        if ((await relatedWorkSection.getAttribute('data-state')) !== 'open') {
            await relatedWorkTrigger.click();
            await expect(relatedWorkSection).toHaveAttribute('data-state', 'open');
        }

        const importCsv = relatedWorkSection.getByTestId('related-work-empty-state').getByRole('button', { name: 'Import CSV', exact: true });
        await expect(importCsv).toBeVisible();
        // The empty state moves as the accordion opens beside the sticky editor toolbar.
        await importCsv.press('Enter');

        const csvImporter = relatedWorkSection.getByText('CSV Bulk Import', { exact: true });
        const validationAlert = page.getByTestId('global-validation-alert');
        const invalidFields = page.locator('[aria-invalid="true"]');
        await expect(csvImporter).toBeVisible();
        await expect(validationAlert).toBeHidden();
        const invalidFieldCountBeforeDownload = await invalidFields.count();

        const downloadPromise = page.waitForEvent('download');
        await relatedWorkSection.getByRole('button', { name: 'Download Example', exact: true }).click();
        const download = await downloadPromise;

        expect(download.suggestedFilename()).toBe('related-works-example.csv');
        await expect(csvImporter).toBeVisible();
        await expect(validationAlert).toBeHidden();
        await expect(invalidFields).toHaveCount(invalidFieldCountBeforeDownload);
    });

    test('imports labels from an Excel CSV export and updates only the selected occurrence on Validate', async ({ page }) => {
        test.setTimeout(180_000);
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
        await gotoWithLocalTlsRetry(page, '/dashboard');
        const headers = { 'X-CSRF-TOKEN': (await page.locator('meta[name="csrf-token"]').getAttribute('content'))!, Accept: 'application/json' };
        const url = 'https://example.org/csv/' + crypto.randomUUID();
        const label = 'Müller, A.; Schmidt, B. "Volume 1"';
        const ids: number[] = [];
        async function labels() {
            const response = await page.request.post('/api/v1/related-identifiers/url-labels/preview', { headers, data: { urls: [url] } });
            expect(response.ok()).toBeTruthy();
            const data = (await response.json()) as { occurrences: { resourceId: number; label: string }[] };
            return ids.map((id) => data.occurrences.find((item) => item.resourceId === id)?.label);
        }
        try {
            for (const [old, relationType] of [
                ['First label', 'Cites'],
                ['Second label', 'Cites'],
                ['Reference label', 'References'],
            ]) {
                const response = await page.request.post('/editor/resources/draft', {
                    headers,
                    data: {
                        intent: 'save-draft',
                        titles: [{ title: old, titleType: 'main-title' }],
                        relatedIdentifiers: [{ identifier: url, identifierType: 'URL', relationType, citationLabel: old }],
                    },
                });
                expect(response.ok(), await response.text()).toBeTruthy();
                ids.push((await response.json()).resource.id);
            }
            const [types, centers, rights] = await Promise.all(
                ['/api/v1/resource-types/ernie', '/api/communities', '/api/v1/licenses/ernie'].map(async (path) =>
                    (await page.request.get(path)).json(),
                ),
            );
            const source = await page.request.post('/editor/resources', {
                headers,
                data: {
                    titles: [{ title: 'CSV label source', titleType: 'main-title' }],
                    year: 2026,
                    language: 'en',
                    accessLevel: 'open',
                    resourceType: types.find((type: { name: string }) => type.name === 'Dataset').id,
                    community_id: centers[0].id,
                    licenses: [rights[0].identifier],
                    authors: [{ type: 'person', position: 0, firstName: 'Ada', lastName: 'Curator' }],
                    descriptions: [{ descriptionType: 'abstract', description: 'CSV label workflow test.' }],
                },
            });
            expect(source.ok(), await source.text()).toBeTruthy();
            const sourceId: number = (await source.json()).resource.id;
            ids.push(sourceId);
            const landingPage = await page.request.post('/resources/' + sourceId + '/landing-page', {
                headers,
                data: { template: 'default_gfz', is_published: false },
            });
            expect(landingPage.ok(), await landingPage.text()).toBeTruthy();
            await gotoWithLocalTlsRetry(page, '/editor?resourceId=' + sourceId);
            await expect(page.getByTestId('main-title-input')).toHaveValue('CSV label source');
            const section = page.getByTestId('related-work-section');
            if ((await section.getAttribute('data-state')) !== 'open') await section.getByTestId('related-work-accordion-trigger').click();
            await section.getByRole('button', { name: 'Import CSV' }).click();
            await expect(section.getByText(/save the worksheet as CSV UTF-8/i)).toBeVisible();
            await section.locator('input[type=file]').setInputFiles({
                name: 'related.csv',
                mimeType: 'text/csv',
                buffer: Buffer.from('identifier;relation_type;label\r\n' + url + ';Cites;' + label),
            });
            const dialog = page.getByRole('dialog', { name: 'Review URL labels' });
            await dialog.getByRole('radio', { name: /CSV.*Müller/ }).check();
            await expect(dialog.getByRole('checkbox')).toHaveCount(2);
            await expect(dialog.getByRole('checkbox', { name: /Second label/ })).not.toBeChecked();
            await expect(dialog.getByText(/Reference label/)).toHaveCount(0);
            await dialog.getByRole('checkbox', { name: /First label/ }).check();
            await dialog.getByRole('button', { name: 'Import 1 Item', exact: true }).click();
            await expect(section.getByLabel('Citation label', { exact: true })).toHaveValue(label);
            const [preview, previewPage] = await Promise.all([
                page.waitForResponse(
                    (response) =>
                        response.url().endsWith('/editor/resources/draft') && response.request().postDataJSON().intent === 'landing-page-preview',
                ),
                page.context().waitForEvent('page'),
                page.getByTestId('show-lp-preview-button').click(),
            ]);
            expect(preview.ok(), await preview.text()).toBeTruthy();
            expect(preview.request().postDataJSON()).not.toHaveProperty('relatedWorkLabelUpdates');
            await previewPage.waitForURL((location) => location.searchParams.has('preview'), { waitUntil: 'commit', timeout: 30_000 });
            await expect(previewPage.getByRole('heading', { name: 'CSV label source', exact: true })).toBeVisible();
            await previewPage.close();
            expect(await labels()).toEqual(['First label', 'Second label', 'Reference label', label]);
            const [save] = await Promise.all([
                page.waitForResponse((response) => response.url().endsWith('/editor/resources') && response.request().method() === 'POST'),
                page.getByTestId('save-resource-button').click(),
            ]);
            expect(save.ok(), await save.text()).toBeTruthy();
            expect(await labels()).toEqual([label, 'Second label', 'Reference label', label]);
            await expect(section.getByRole('button', { name: 'Review pending updates' })).toHaveCount(0);
            await page.reload({ waitUntil: 'domcontentloaded' });
            if ((await section.getAttribute('data-state')) !== 'open') await section.getByTestId('related-work-accordion-trigger').click();
            await expect(section.getByLabel('Citation label', { exact: true })).toHaveValue(label);
        } finally {
            for (const id of ids) {
                const removed = await page.request.delete('/resources/' + id, { headers, maxRedirects: 0 });
                expect(removed.status()).toBe(302);
            }
        }
    });

    test('a license near the end of a large catalog can be found and selected', async ({ page }) => {
        const targetLicense = {
            id: 600,
            identifier: 'ZZZ-PLAYWRIGHT-600',
            name: 'ZZZ Playwright License 600',
            uri: 'https://example.test/licenses/zzz-playwright-600',
            scheme_uri: 'https://spdx.org/licenses/',
        };
        const licenses = [
            ...Array.from({ length: 599 }, (_, index) => ({
                id: index + 1,
                identifier: `PLAYWRIGHT-${String(index + 1).padStart(3, '0')}`,
                name: `Playwright License ${String(index + 1).padStart(3, '0')}`,
                uri: `https://example.test/licenses/${index + 1}`,
                scheme_uri: 'https://spdx.org/licenses/',
            })),
            targetLicense,
        ];

        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });
        await page.route('**/api/v1/licenses/ernie', async (route) => {
            await route.fulfill({ json: licenses });
        });

        await gotoWithLocalTlsRetry(page, '/editor');
        const licensesTrigger = page.locator('[data-slot="accordion-trigger"]', { hasText: /Licenses.*Rights/i });
        await expect(page.getByTestId('resource-info-section')).toBeVisible({ timeout: 30_000 });

        if ((await licensesTrigger.getAttribute('aria-expanded')) !== 'true') {
            await licensesTrigger.click();
        }

        const licenseSelect = page.getByTestId('license-select-0');
        await licenseSelect.click();
        const searchInput = page.getByPlaceholder('Search licenses...');
        await searchInput.fill(targetLicense.identifier);
        await page.getByRole('option', { name: targetLicense.name, exact: true }).click();

        await expect(licenseSelect).toContainText(targetLicense.name);
    });

    test('collapsing a form group preserves unsaved editor state without reloading the editor', async ({ page, context }) => {
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

        const resourcesPage = new ResourcesPage(page);
        await gotoWithLocalTlsRetry(page, '/resources');
        await expect(resourcesPage.heading).toBeVisible({ timeout: 30_000 });
        await resourcesPage.search(SEEDED_RESOURCE_DOI);

        const editorPagePromise = context.waitForEvent('page');
        await page.getByText('Playwright: Published Resource', { exact: true }).click();
        const editorPage = await editorPagePromise;
        const licensesTrigger = editorPage.locator('[data-slot="accordion-trigger"]', { hasText: /Licenses.*Rights/i });
        let initialExpanded: boolean | null = null;

        try {
            await editorPage.waitForURL((url) => url.pathname === '/editor' && /^\d+$/.test(url.searchParams.get('resourceId') ?? ''), {
                timeout: 30_000,
            });
            await expect(editorPage.getByTestId('resource-info-section')).toBeVisible({ timeout: 30_000 });
            await expect(editorPage.getByTestId('editor-loading-modal')).toHaveCount(0);
            await editorPage.waitForLoadState('networkidle').catch(() => undefined);

            initialExpanded = (await licensesTrigger.getAttribute('aria-expanded')) === 'true';
            if (!initialExpanded) {
                const expandPreferenceResponse = waitForAccordionPreferenceUpdate(editorPage);
                await licensesTrigger.click();
                expect((await expandPreferenceResponse).status()).toBe(204);
                await expect(licensesTrigger).toHaveAttribute('aria-expanded', 'true');
            }

            const unsavedTitle = `UNSAVED ACCORDION REGRESSION ${Date.now()}`;
            const titleInput = editorPage.getByTestId('main-title-input');
            await titleInput.fill(unsavedTitle);
            await expect(titleInput).toHaveValue(unsavedTitle);

            await editorPage.evaluate((marker) => {
                const monitoredWindow = window as typeof window & Record<string, boolean>;
                const resourceInfoSection = document.querySelector<HTMLElement>('[data-testid="resource-info-section"]');

                monitoredWindow[marker] = false;
                if (resourceInfoSection) {
                    resourceInfoSection.dataset.accordionReloadMarker = 'original';
                }

                new MutationObserver(() => {
                    if (document.querySelector('[data-testid="editor-loading-modal"]')) {
                        monitoredWindow[marker] = true;
                    }
                }).observe(document.body, { childList: true, subtree: true });
            }, EDITOR_RELOAD_MODAL_MARKER);

            const editorGetRequests: string[] = [];
            const recordEditorGet = (request: import('@playwright/test').Request) => {
                const url = new URL(request.url());

                if (request.method() === 'GET' && url.pathname === '/editor') {
                    editorGetRequests.push(request.url());
                }
            };
            editorPage.on('request', recordEditorGet);

            const collapsePreferenceResponse = waitForAccordionPreferenceUpdate(editorPage);
            await licensesTrigger.click();
            const preferenceResponse = await collapsePreferenceResponse;
            expect(preferenceResponse.status()).toBe(204);
            await editorPage.waitForTimeout(750);

            editorPage.off('request', recordEditorGet);
            await expect(licensesTrigger).toHaveAttribute('aria-expanded', 'false');
            await expect(titleInput).toHaveValue(unsavedTitle);
            await expect(editorPage.getByTestId('editor-loading-modal')).toHaveCount(0);
            expect(editorGetRequests).toEqual([]);
            expect(
                await editorPage.evaluate((marker) => {
                    const monitoredWindow = window as typeof window & Record<string, boolean>;
                    const resourceInfoSection = document.querySelector<HTMLElement>('[data-testid="resource-info-section"]');

                    return {
                        modalSeen: monitoredWindow[marker],
                        originalFormPreserved: resourceInfoSection?.dataset.accordionReloadMarker === 'original',
                    };
                }, EDITOR_RELOAD_MODAL_MARKER),
            ).toEqual({ modalSeen: false, originalFormPreserved: true });
        } finally {
            if (!editorPage.isClosed()) {
                const isExpanded = (await licensesTrigger.getAttribute('aria-expanded').catch(() => null)) === 'true';
                if (initialExpanded !== null && isExpanded !== initialExpanded) {
                    const restorePreferenceResponse = waitForAccordionPreferenceUpdate(editorPage);
                    await licensesTrigger.click();
                    await restorePreferenceResponse;
                }

                await editorPage.close();
            }
        }
    });
});

test.describe('Localized editor dates', () => {
    test.use({ locale: 'de-DE' });

    test('accepts a German date, offers historical calendar years, and reloads the saved ISO value', async ({ page }) => {
        await gotoWithLocalTlsRetry(page, '/login');
        await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
        await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
        await page.getByRole('button', { name: 'Log in' }).click();
        await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 });

        await gotoWithLocalTlsRetry(page, '/editor');
        await expect(page.getByTestId('resource-info-section')).toBeVisible({ timeout: 30_000 });
        await page.getByRole('textbox', { name: /Title/ }).first().fill(`Issue 1351 localized date ${Date.now()}`);

        const datesTrigger = page.locator('[data-slot="accordion-trigger"]', { hasText: 'Dates' });
        if ((await datesTrigger.getAttribute('aria-expanded')) !== 'true') await datesTrigger.click();
        await page.getByRole('button', { name: 'Add Date' }).click();

        const dateInput = page.locator('input[id$="-date"]').first();
        await dateInput.fill('24.09.2020');
        await dateInput.blur();
        await expect(dateInput).toHaveValue('24.09.2020');

        await page.getByRole('button', { name: 'Choose date' }).first().click();
        const yearInput = page.locator('[data-slot="popover-content"][data-state="open"]').getByRole('spinbutton', { name: 'Year' });
        await expect(yearInput).toBeVisible();
        await yearInput.fill('1661');
        await yearInput.press('Enter');
        await expect(yearInput).toHaveValue('1661');
        await page.keyboard.press('Escape');

        const saveResponsePromise = page.waitForResponse(
            (response) => response.url().endsWith('/editor/resources/draft') && response.request().method() === 'POST',
        );
        await page.getByTestId('save-draft-button').click();
        const saveResponse = await saveResponsePromise;
        expect(saveResponse.ok()).toBeTruthy();
        expect(saveResponse.request().postDataJSON().dates[0].startDate).toBe('2020-09-24');
        const saved = (await saveResponse.json()) as { resource: { id: number } };

        await gotoWithLocalTlsRetry(page, `/editor?resourceId=${saved.resource.id}`);
        if ((await datesTrigger.getAttribute('aria-expanded')) !== 'true') await datesTrigger.click();
        await expect(page.locator('input[id$="-date"]').first()).toHaveValue('24.09.2020', { timeout: 60_000 });
    });
});

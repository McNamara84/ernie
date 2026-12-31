import { expect, type Locator, type Page } from '@playwright/test';

import { test } from '../fixtures/authenticated';

function card(page: Page, value: string): Locator {
    return page.getByTestId('settings-accordion').locator(`[data-accordion-value="${value}"]`);
}

function trigger(page: Page, value: string): Locator {
    return card(page, value).locator('[data-slot="accordion-trigger"]');
}

async function applyProductionReferrerPolicy(page: Page) {
    await page.evaluate(() => {
        const policy = document.createElement('meta');
        policy.name = 'referrer';
        policy.content = 'no-referrer';
        document.head.append(policy);
    });
}

async function expectAllCards(page: Page, expanded: boolean) {
    const accordion = page.getByTestId('settings-accordion');
    await expect(accordion.locator('[data-slot="accordion-trigger"]')).toHaveCount(16);
    await expect(accordion.locator(`[data-slot="accordion-trigger"][aria-expanded="${expanded}"]`)).toHaveCount(16);
    await expect(accordion.getByRole('button', { name: 'Expand all settings cards' })).toHaveCount(expanded ? 0 : 16);
    await expect(accordion.getByRole('button', { name: 'Collapse all settings cards' })).toHaveCount(expanded ? 16 : 0);
}

async function saveSettings(page: Page) {
    // Include Inertia's client-side page update in the completed save.
    const finishedVisit = page.evaluate(() => {
        return new Promise<void>((resolve) => {
            document.addEventListener('inertia:finish', () => resolve(), { once: true });
        });
    });
    const response = page.waitForResponse((result) => {
        return result.request().method() === 'POST' && new URL(result.url()).pathname === '/data-editor-settings';
    });
    const refreshed = page.waitForResponse((result) => {
        return result.request().method() === 'GET' && new URL(result.url()).pathname === '/data-editor-settings';
    });
    await page.getByRole('button', { name: 'Save changes' }).click();
    const savedResponse = await response;
    expect(savedResponse.status()).toBeLessThan(400);
    const refreshedResponse = await refreshed;
    expect(refreshedResponse.status()).toBe(200);
    // Response headers can arrive well before the complete settings payload.
    // Wait for the body before checking that Inertia finished the save.
    expect(await refreshedResponse.finished()).toBeNull();
    expect(refreshedResponse.headers()['x-inertia']).toBe('true');
    await finishedVisit;
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    return savedResponse;
}

test.describe('Editor Settings accordion', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/data-editor-settings');
        await expect(page.getByRole('heading', { name: 'Data Editor Settings', exact: true })).toBeVisible();
    });

    for (const vocabulary of [
        {
            section: 'persistent-identifiers',
            row: 'pid-setting-row-ror',
            base: 'pid-settings',
            type: 'ror',
            countField: 'itemCount',
            label: 'organizations',
        },
        { section: 'thesauri', row: 'thesaurus-row-platforms', base: 'thesauri', type: 'platforms', countField: 'conceptCount', label: 'concepts' },
    ]) {
        test(`updates ${vocabulary.type} in place and keeps the settings draft`, async ({ page }) => {
            const { section, row, base, type, countField, label } = vocabulary;
            const requests: string[] = [];
            page.on('request', (request) => {
                const path = new URL(request.url()).pathname;
                if (path === '/data-editor-settings' || path.startsWith(`/${base}/`) || request.isNavigationRequest()) {
                    requests.push(`${request.method()} ${path}`);
                }
            });
            await page.route(`**/${base}/${type}/check`, (route) =>
                route.fulfill({ json: { updateAvailable: true, localCount: 9, remoteCount: 15 } }),
            );
            await page.route(`**/${base}/${type}/update`, (route) => route.fulfill({ json: { jobId: 'vocabulary-job' } }));
            await page.route(`**/${base}/update-status/vocabulary-job`, (route) =>
                route.fulfill({ json: { status: 'completed', progress: 'Update completed', exists: true, [countField]: 12, lastUpdated: null } }),
            );
            // Observe an explicit form submission without changing the shared dev database.
            await page.route(
                (url) => url.pathname === '/data-editor-settings',
                (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 204 }) : route.continue()),
            );
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await trigger(page, section).click();
            const entry = page.getByTestId(row);
            const toggle = entry.getByRole('checkbox').first();
            const original = await toggle.isChecked();
            await toggle.click();
            const save = page.getByRole('button', { name: 'Save changes' });
            await expect(save).toBeEnabled();

            await entry.getByRole('button', { name: 'Check for Updates' }).click();
            const update = entry.getByRole('button', { name: 'Update Now' });
            await update.evaluate((button) => button.scrollIntoView({ block: 'center', behavior: 'instant' }));
            // The first download shortens the warning above this row. Browsers then change scrollY to keep the row
            // in place, so only its position on the screen shows whether the page moved for the user.
            const top = () => entry.evaluate((element) => element.getBoundingClientRect().top);
            const before = await top();
            await page.clock.install();
            await update.click();
            await expect(entry.getByText(`12 ${label}`, { exact: true })).toBeVisible();
            await page.clock.fastForward(2000);

            expect(requests).toEqual([`POST /${base}/${type}/check`, `POST /${base}/${type}/update`, `GET /${base}/update-status/vocabulary-job`]);
            expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
            await expect(trigger(page, section)).toHaveAttribute('aria-expanded', 'true');
            await expect(toggle).toBeChecked({ checked: !original });
            await expect(save).toBeEnabled();
            const submitted = page.waitForRequest((request) => new URL(request.url()).pathname === '/data-editor-settings' && request.method() === 'POST');
            await save.click();
            await submitted;
        });
    }

    test('animates a panel to its content height and respects reduced motion', async ({ page }) => {
        const button = trigger(page, 'resource-types');
        const panel = card(page, 'resource-types').locator('[data-slot="accordion-content"]');
        const durationMs = () =>
            panel.evaluate((element) => {
                const duration = getComputedStyle(element).animationDuration;
                return Number.parseFloat(duration) * (duration.endsWith('ms') ? 1 : 1000);
            });

        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await button.click();
        await expect(panel).toHaveCSS('animation-name', 'accordion-down');
        await expect.poll(durationMs).toBeGreaterThan(1);
        await expect
            .poll(() =>
                panel.evaluate((element) => {
                    const height = Number.parseFloat(getComputedStyle(element).getPropertyValue('--radix-accordion-content-height'));
                    return height > 0 && Math.abs(element.getBoundingClientRect().height - height) <= 1;
                }),
            )
            .toBe(true);
        await button.click();
        await expect(panel).toBeHidden();

        await page.emulateMedia({ reducedMotion: 'reduce' });
        await button.click();
        await expect(panel).toBeVisible();
        await expect.poll(durationMs).toBeLessThanOrEqual(1);
        await button.click();
        await expect(panel).toBeHidden();
    });

    for (const viewport of [
        { width: 1280, height: 800 },
        { width: 375, height: 812 },
    ]) {
        test(`supports independent cards and keyboard bulk controls at ${viewport.width}px`, async ({ page }) => {
            await page.setViewportSize(viewport);
            await expectAllCards(page, false);

            for (const value of ['contributor-person-roles', 'contributor-institution-roles', 'contributor-both-roles']) {
                await trigger(page, value).click();
            }
            for (const value of ['contributor-person-roles', 'contributor-institution-roles', 'contributor-both-roles']) {
                await expect(trigger(page, value)).toHaveAttribute('aria-expanded', 'true');
                await expect(card(page, value).getByRole('table')).toBeVisible();
            }

            const heading = trigger(page, 'contributor-both-roles');
            const expand = card(page, 'contributor-both-roles').getByRole('button', { name: 'Expand all settings cards' });
            await expand.focus();
            await expect(expand).toBeInViewport();
            await page.keyboard.press('Enter');
            await expectAllCards(page, true);
            await expect(heading).toBeFocused();

            const collapse = card(page, 'contributor-both-roles').getByRole('button', { name: 'Collapse all settings cards' });
            await collapse.focus();
            await page.keyboard.press('Space');
            await expectAllCards(page, false);
            await expect(heading).toBeFocused();
            await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();

            // Expansion state is page-local for every card. Use a short list for
            // reload/navigation; bulk expansion above covers the full license list.
            const transientCard = trigger(page, 'resource-types');
            await transientCard.click();
            await expect(transientCard).toHaveAttribute('aria-expanded', 'true');
            await page.reload();
            await expectAllCards(page, false);

            await transientCard.click();
            await expect(transientCard).toHaveAttribute('aria-expanded', 'true');
            await page.goto('/dashboard');
            await page.goto('/data-editor-settings');
            await expectAllCards(page, false);
        });
    }

    test('returns a validation error to the settings form with a vocabulary URL in the session', async ({ page }) => {
        await applyProductionReferrerPolicy(page);
        // An older editor tab can leave a vocabulary URL in the shared session.
        await page.evaluate(async () => {
            await fetch('/vocabularies/gcmd-platforms');
        });
        await trigger(page, 'resource-types').click();
        const name = card(page, 'resource-types').getByRole('textbox', { name: 'Name', exact: true }).first();
        await name.fill('');

        const result = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/data-editor-settings');
        const save = page.getByRole('button', { name: 'Save changes' });
        await save.click();
        const returned = await result;
        expect(returned.headers()['x-inertia']).toBe('true');
        expect(await returned.json()).toMatchObject({
            component: 'data-editor-settings',
            props: { errors: { 'resourceTypes.0.name': expect.any(String) } },
        });
        await expect(page).toHaveURL('/data-editor-settings');
        await expect(name).toHaveValue('');
        await expect(save).toBeEnabled();
    });

    test.describe('saving settings', () => {
        // Settings are shared across browser projects. Save and restore them once
        // while the other projects exercise the controls without changing data.
        test.describe.configure({ mode: 'default' });
        test.skip(({ browserName }) => browserName !== 'chromium', 'The shared settings save is covered in Chromium.');

        test('enables Text after an Inertia visit from the Data Editor without a referrer', async ({ page }) => {
            test.setTimeout(180_000);
            await page.emulateMedia({ reducedMotion: 'reduce' });
            const resourceTypes = trigger(page, 'resource-types');
            const textRow = card(page, 'resource-types')
                .getByRole('row')
                .filter({ has: page.locator('input[value="Text"]') });
            const active = textRow.getByRole('checkbox', { name: 'ERNIE active', exact: true });
            await resourceTypes.click();
            await expect(active).toBeVisible();
            const originallyActive = await active.isChecked();

            try {
                if (originallyActive) {
                    await active.press('Space');
                    await expect(active).not.toBeChecked();
                    await saveSettings(page);
                }

                // Exercise the real vocabulary web route even on stacks with no local GCMD snapshot.
                await page.route(
                    '**/api/v1/vocabularies/thesauri-availability',
                    async (route) => {
                        const response = await route.fetch();
                        await route.fulfill({ response, json: { ...(await response.json()), platforms: { available: true } } });
                    },
                    { times: 1 },
                );
                const platforms = page.waitForResponse((response) => new URL(response.url()).pathname === '/vocabularies/gcmd-platforms');
                await page.goto('/editor');
                const vocabulary = await platforms;
                expect(await vocabulary.request().headerValue('x-requested-with')).toBe('XMLHttpRequest');
                expect(await vocabulary.finished()).toBeNull();
                await applyProductionReferrerPolicy(page);
                await page.getByRole('tab', { name: 'Administration workspace' }).click();
                await page.getByRole('link', { name: 'Data Editor Settings', exact: true }).click();
                await resourceTypes.click();
                await expect(active).not.toBeChecked();
                await active.press('Space');
                await expect(active).toBeChecked();
                const saved = await saveSettings(page);
                expect(await saved.request().headerValue('referer')).toBeNull();
                await expect(page).toHaveURL('/data-editor-settings');
                await expect(page.getByTestId('settings-save-status')).toHaveText('Changes saved');

                await page.reload();
                await resourceTypes.click();
                await expect(active).toBeChecked();
                const editor = await page.context().newPage();
                await editor.goto('/editor');
                await editor.getByTestId('resource-type-select').click();
                await expect(editor.getByRole('option', { name: 'Text', exact: true })).toBeVisible();
                await editor.close();
            } finally {
                await page.goto('/data-editor-settings');
                await resourceTypes.click();
                if ((await active.isChecked()) !== originallyActive) {
                    await active.press('Space');
                    await expect(active).toBeChecked({ checked: originallyActive });
                    await saveSettings(page);
                }
            }
        });

        test('preserves unsaved values through bulk actions and open cards after a real save', async ({ page }) => {
            // This round trip saves and restores the shared settings, including the
            // two redirected responses and a reload of the complete license list.
            test.setTimeout(180_000);
            await trigger(page, 'resource-types').click();
            const name = card(page, 'resource-types').getByRole('textbox', { name: 'Name', exact: true }).first();
            const originalName = await name.inputValue();
            const editedName = `${originalName} (accordion test)`;

            try {
                await name.fill(editedName);
                await card(page, 'resource-types').getByRole('button', { name: 'Collapse all settings cards' }).click();
                await expect(page.getByRole('button', { name: 'Save changes' })).toBeEnabled();
                await card(page, 'licenses').getByRole('button', { name: 'Expand all settings cards' }).click();
                await expect(name).toHaveValue(editedName);

                await saveSettings(page);
                await expectAllCards(page, true);
                await expect(name).toHaveValue(editedName);
                await page.reload();
                await expectAllCards(page, false);
                await trigger(page, 'resource-types').click();
                await expect(name).toHaveValue(editedName);
            } finally {
                // Recover the saved values even if a client-side assertion fails.
                await page.reload();
                if ((await trigger(page, 'resource-types').getAttribute('aria-expanded')) === 'false') {
                    await trigger(page, 'resource-types').click();
                }
                await name.fill(originalName);
                if (await page.getByRole('button', { name: 'Save changes' }).isEnabled()) {
                    await saveSettings(page);
                }
            }
        });
    });
});

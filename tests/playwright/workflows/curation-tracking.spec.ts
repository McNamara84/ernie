import { expect, test } from '@playwright/test';

import { curationFixture as fixture } from '../helpers/curation-fixture';
import { loginAsTestUser } from '../helpers/test-helpers';

test.describe('Curation tracking', () => {
    test('hands over a resource through My Resources and preserves unsaved metadata', async ({ page }, testInfo) => {
        test.setTimeout(180_000);
        const data = fixture(testInfo, 'create');
        try {
            await loginAsTestUser(page, data.email, data.password);
            const trackingLink = page.locator('[data-tour="sidebar-root"]').getByRole('link', { name: 'Tracking', exact: true });
            await trackingLink.click();
            await expect(page).toHaveURL((url) => url.pathname === '/tracking');
            await expect(page).toHaveTitle(/^Tracking\b/);
            await expect(page.getByRole('heading', { name: 'Tracking', level: 1 })).toBeVisible();
            await expect(page.getByRole('navigation', { name: 'breadcrumb' })).toHaveText('Tracking');
            await expect(trackingLink).toHaveAttribute('aria-current', 'page');

            const myResources = page.getByRole('checkbox', { name: 'My Resources' });
            await myResources.check();
            await expect(myResources).toBeChecked();
            await expect(page).toHaveURL((url) => url.pathname === '/tracking' && url.searchParams.get('mine') === '1');
            await page.getByRole('button', { name: 'Show details', exact: true }).click();
            await expect(page.getByRole('heading', { name: 'Open checklist items', exact: true })).toBeVisible();
            await page.getByRole('combobox', { name: 'Sort by' }).click();
            await page.getByRole('option', { name: 'First saved', exact: true }).click();
            await expect(page).toHaveURL(/sort=created/);
            await expect(page.getByRole('button', { name: 'Hide details', exact: true })).toBeVisible();
            await expect(page.getByRole('heading', { name: 'Open checklist items', exact: true })).toBeVisible();
            await page.getByRole('link', { name: data.title, exact: true }).click();
            await expect(page).toHaveURL(new RegExp(`resourceId=${data.id}`));
            const titleInput = page.getByTestId('main-title-input');
            await expect(titleInput).toHaveValue(data.title, { timeout: 60_000 });
            await page.route('**/editor/resources/draft', (route) => route.abort());
            await titleInput.fill(`${data.title} unsaved`);
            await expect(titleInput).toHaveValue(`${data.title} unsaved`);
            const trigger = page.getByRole('button', { name: 'Curation', exact: true }).filter({ visible: true });
            await trigger.click();
            const panel = page.getByRole('dialog', { name: 'Curation', exact: true });
            await expect(panel.getByRole('checkbox', { name: 'Data received', exact: true })).toBeVisible();
            const saved = page.waitForResponse(
                (response) => response.url().endsWith('/curation/checklist/data_received') && response.request().method() === 'PATCH',
            );
            await panel.getByRole('checkbox', { name: 'Data received', exact: true }).click();
            expect((await saved).status()).toBe(200);
            await expect(panel.getByRole('checkbox', { name: 'Data received', exact: true })).toBeChecked();
            const checkAll = panel.getByRole('button', { name: 'Check all', exact: true });
            await checkAll.click();
            await expect(panel.getByRole('checkbox', { name: 'Approval by the authors received', exact: true })).toBeChecked();
            await expect(checkAll).toBeDisabled();
            await expect(panel.getByText('Approval by the authors received: done', { exact: true })).toBeVisible();
            await panel.getByRole('button', { name: 'Hand over', exact: true }).click();
            await panel.getByRole('combobox', { name: 'New lead curator' }).click();
            // The long names wrap differently while the list opens, which moves the options.
            await page.getByRole('option', { name: `Browser Handover (next-${data.tag}@example.test)`, exact: true }).press('Enter');
            await panel.getByLabel('Handover note (optional)').fill('Check the time zone before review.');
            await panel.getByRole('button', { name: 'Save responsibility' }).click();
            await expect(panel.getByText('Lead: Browser Handover', { exact: true })).toBeVisible();
            await expect(panel.getByText('Browser Curator', { exact: true }).first()).toBeVisible();
            await panel.getByLabel('New note', { exact: true }).fill('Data is ready for review.');
            await panel.getByRole('button', { name: 'Add note', exact: true }).click();
            await expect(panel.getByText('Data is ready for review.', { exact: true })).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(titleInput).toHaveValue(`${data.title} unsaved`);
            await trigger.click();
            await expect(panel.getByRole('checkbox', { name: 'Approval by the authors received', exact: true })).toBeChecked();
            await expect(checkAll).toBeDisabled();
            const tracking = await page.context().newPage();
            await tracking.goto('/tracking?mine=1');
            await expect(tracking.getByRole('link', { name: data.title, exact: true })).toBeVisible();
            await tracking.getByRole('button', { name: 'Show details' }).click();
            await expect(tracking.getByText('Data is ready for review.', { exact: true })).toBeVisible();
            await tracking.close();
        } finally {
            fixture(testInfo, 'clean', data);
        }
    });

    test('offers keyboard-accessible read-only curation to beginners on mobile', async ({ page }, testInfo) => {
        test.setTimeout(180_000);
        const data = fixture(testInfo, 'create');
        try {
            await page.setViewportSize({ width: 375, height: 812 });
            await loginAsTestUser(page, data.beginnerEmail, data.password);
            await page.goto(`/editor?resourceId=${data.id}`);
            const trigger = page.getByRole('button', { name: 'Curation', exact: true }).filter({ visible: true });
            await expect(trigger).toBeVisible({ timeout: 60_000 });
            await trigger.focus();
            await page.keyboard.press('Enter');
            const panel = page.getByRole('dialog', { name: 'Curation', exact: true });
            await expect(panel.getByText('Read-only access to curation.')).toBeVisible();
            await expect(panel.getByRole('checkbox', { name: 'Data received', exact: true })).toBeDisabled();
            await expect(panel.getByRole('button', { name: 'Add note', exact: true })).toHaveCount(0);
            await expect(panel.getByRole('button', { name: 'Check all', exact: true })).toHaveCount(0);
            await expect(panel).toBeInViewport();
            await page.keyboard.press('Escape');
            await expect(trigger).toBeFocused();
        } finally {
            fixture(testInfo, 'clean', data);
        }
    });
});

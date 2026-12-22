import { expect } from '@playwright/test';

import { test } from '../fixtures/authenticated';
import { prepareHtmlInterception } from '../helpers/navigation';

for (const width of [390, 768, 1024, 1440]) {
    for (const type of ['resource', 'igsn'] as const) {
        test(`${type} template editor keeps module controls inside their rows at ${width}px`, async ({ page }) => {
            await page.setViewportSize({ width, height: 1000 });
            // Render a custom copy through the real page without saving a template.
            await prepareHtmlInterception(page);
            let injected = false;
            await page.route('**/landing-pages', async (route) => {
                if (route.request().resourceType() !== 'document') return route.continue();
                const response = await route.fetch();
                const html = (await response.text()).replace(
                    /(<script[^>]*data-page="app"[^>]*>)([\s\S]*?)(<\/script>)/,
                    (_match, open: string, raw: string, close: string) => {
                        const payload = JSON.parse(raw);
                        const original = payload.props.templates.find(
                            (template: { template_type: string; is_default: boolean }) => template.template_type === type && template.is_default,
                        );
                        expect(original).toBeTruthy();
                        payload.props.templates = [
                            {
                                ...original,
                                id: 999999,
                                name: 'Responsive layout test',
                                is_default: false,
                                hidden_sections: [],
                                communities: [],
                                communities_count: 0,
                                landing_pages_count: 0,
                            },
                        ];
                        injected = true;
                        return open + JSON.stringify(payload).replaceAll('<', '\\u003c') + close;
                    },
                );
                await route.fulfill({ status: response.status(), contentType: 'text/html', body: html });
            });
            await page.goto('/landing-pages');
            expect(injected).toBe(true);
            const edit = page.getByRole('button', { name: 'Edit', exact: true });
            await expect(edit).toBeVisible();
            // Activate the card's action independently of its position during page layout.
            await edit.press('Enter');
            const dialog = page.getByRole('dialog', { name: 'Edit Template', exact: true });
            await expect(dialog).toBeVisible();
            // The opening animation scales and moves the dialog while it is already visible.
            await dialog.evaluate(async (element) => {
                await Promise.all(element.getAnimations().map((animation) => animation.finished));
            });
            await expect
                .poll(() =>
                    dialog.evaluate((element) => {
                        const rect = element.getBoundingClientRect();
                        return rect.left >= 15 && rect.right <= innerWidth - 15 && element.scrollWidth <= element.clientWidth;
                    }),
                )
                .toBe(true);
            if (width >= 1024) {
                expect((await dialog.boundingBox())!.width).toBeGreaterThanOrEqual(990);
            }
            if (width < 768) {
                await dialog.getByLabel('Editor section').selectOption('cards');
            } else {
                await dialog.getByRole('tab', { name: 'Cards & titles' }).click();
            }
            const left = await dialog.getByTestId(`${type}-left-column`).boundingBox();
            const right = await dialog.getByTestId(`${type}-right-column`).boundingBox();
            if (width >= 1024) {
                expect(Math.abs(left!.y - right!.y)).toBeLessThan(1);
                expect(right!.x).toBeGreaterThan(left!.x + left!.width);
            } else {
                expect(right!.y).toBeGreaterThan(left!.y + left!.height);
            }

            async function expectControlsFit() {
                const handles = dialog.getByRole('button', { name: /^Reorder / });
                await expect(handles.first()).toBeVisible();
                const violations: (string | null)[] = [];
                // Firefox 159 crashes in evaluateAll for this fixture. Measure each
                // row separately while preserving every overflow and overlap check.
                for (const handle of await handles.all()) {
                    const rowViolations = await handle.evaluate((element) => {
                        const row = element.parentElement!;
                        const bounds = row.getBoundingClientRect();
                        const label = row.querySelector('span')!.getBoundingClientRect();
                        const controls = [...row.querySelectorAll('button')];
                        const fits =
                            row.scrollWidth <= row.clientWidth &&
                            controls.every((control, index) => {
                                const rect = control.getBoundingClientRect();
                                return (
                                    rect.left >= bounds.left &&
                                    rect.right <= bounds.right &&
                                    (index === 0 ? rect.right <= label.left : rect.left >= label.right)
                                );
                            });
                        return fits ? [] : [element.getAttribute('aria-label')];
                    });
                    violations.push(...rowViolations);
                }
                expect(violations).toEqual([]);
            }
            await expectControlsFit();
            await dialog.getByRole('button', { name: 'Hide Usage', exact: true }).click();
            await expect(dialog.getByTestId(`${type}-hidden-column`).getByText('Usage', { exact: true })).toBeVisible();
            await expectControlsFit();
            await dialog.getByRole('button', { name: 'Show Usage in right column', exact: true }).click();
            await expect(dialog.getByTestId(`${type}-right-column`).getByText('Usage', { exact: true })).toBeVisible();
            await dialog.getByRole('button', { name: 'Edit Usage title' }).click();
            await dialog.getByLabel('Title for Usage').fill('LongHeading'.repeat(10));
            await dialog.getByRole('button', { name: 'Apply Usage title' }).click();
            await expectControlsFit();
            if (type === 'igsn') {
                if (width < 768) await dialog.getByLabel('Editor section').selectOption('fields');
                else await dialog.getByRole('tab', { name: 'Metadata fields' }).click();
                await dialog.getByRole('button', { name: 'Move Purpose from General' }).click();
                const move = page.getByRole('dialog', { name: 'Move Purpose' });
                await move.getByLabel('Destination card').selectOption('acquisition');
                await move.getByRole('combobox', { name: 'Position', exact: true }).selectOption('2');
                await move.getByRole('button', { name: 'Move field' }).click();
                const third = dialog.getByRole('list', { name: 'Fields in Acquisition' }).getByRole('listitem').nth(2);
                await expect(third).toContainText('Purpose');
                await expect(third.getByRole('button', { name: 'Move Purpose from Acquisition' })).toBeFocused();
                await expect(dialog.getByRole('status', { name: 'Field changes' })).toContainText('position 3');
                expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
                await dialog.getByRole('button', { name: 'Undo' }).click();
                await expect(dialog.getByRole('button', { name: 'Move Purpose from General' })).toBeVisible();
            }
            await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        });
    }
}

test('saves and reloads a cloned IGSN title and an exact cross-card drop', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1050 });
    await page.goto('/landing-pages');
    const headers = { 'X-CSRF-TOKEN': (await page.locator('meta[name="csrf-token"]').getAttribute('content'))!, Accept: 'application/json' };
    const name = 'IGSN layout test ' + crypto.randomUUID();
    const created = await page.request.post('/landing-pages', { headers, data: { template_type: 'igsn', name } });
    expect(created.status()).toBe(201);
    const { template } = await created.json();
    expect(template.name).toBe(name);
    expect(template.is_default).toBe(false);
    const url = '/landing-pages/' + template.id;
    try {
        await page.reload();
        const card = page.locator('[data-slot="card"]').filter({ has: page.getByText(name, { exact: true }) });
        const edit = card.getByRole('button', { name: 'Edit', exact: true });
        await edit.click();
        const dialog = page.getByRole('dialog', { name: 'Edit Template', exact: true });
        await dialog.getByRole('tab', { name: 'Cards & titles' }).click();
        await dialog.getByRole('button', { name: 'Edit Repositories title' }).click();
        const title = dialog.getByLabel('Title for Repositories');
        await title.fill('Sample storage');
        await title.press('Enter');
        await dialog.getByRole('tab', { name: 'Metadata fields' }).click();

        const handle = dialog.getByRole('button', { name: 'Drag Purpose' });
        const rock = dialog.getByRole('list', { name: 'Fields in Acquisition' }).getByText('Rock Type', { exact: true });
        await handle.scrollIntoViewIfNeeded();
        await expect(rock).toBeInViewport();
        await handle.hover();
        const target = (await rock.boundingBox())!;
        await page.mouse.down();
        await page.mouse.move(target.x + 10, target.y + 1, { steps: 20 });
        await expect(dialog.getByRole('button', { name: 'Drag Purpose' })).toHaveAttribute('aria-pressed', 'true');
        // The drop uses the last rendered position. Release only when the insertion mark has reached the target.
        const marked = dialog.getByRole('listitem').filter({ has: page.locator('[data-slot="insertion-mark"]') });
        await expect(marked).toContainText('Rock Type');
        await page.mouse.up();
        await expect(marked).toHaveCount(0);
        const third = dialog.getByRole('list', { name: 'Fields in Acquisition' }).getByRole('listitem').nth(2);
        await expect(third).toContainText('Purpose');
        await expect(third.getByRole('button', { name: 'Move Purpose from Acquisition' })).toBeFocused();
        const [saved] = await Promise.all([
            page.waitForResponse((response) => response.request().method() === 'PUT' && new URL(response.url()).pathname === url),
            // dnd-kit suppresses document clicks for 50 ms after a drop. Release the next click after that guard.
            dialog.getByRole('button', { name: 'Save Changes' }).click({ delay: 75 }),
        ]);
        expect(saved.ok()).toBe(true);
        await expect(dialog).toBeHidden();
        await page.reload();
        await edit.click();
        await dialog.getByRole('tab', { name: 'Cards & titles' }).click();
        await dialog.getByRole('button', { name: 'Edit Repositories title' }).click();
        await expect(title).toHaveValue('Sample storage');
        await dialog.getByRole('tab', { name: 'Metadata fields' }).click();
        await expect(third).toContainText('Purpose');
        await expect(dialog.getByRole('button', { name: 'Move Purpose from General' })).toHaveCount(0);
    } finally {
        const removed = await page.request.delete(url, { headers });
        expect(removed.ok()).toBe(true);
    }
});

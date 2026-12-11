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
            await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        });
    }
}

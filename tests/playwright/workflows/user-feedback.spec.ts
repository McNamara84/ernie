import { expect } from '@playwright/test';

import { test } from '../fixtures/authenticated';

const resourceTitle = 'Playwright: Curation Resource (no landing page)';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a+ocAAAAASUVORK5CYII=';

test('reports the saved resource from the editor and attaches screenshots from its landing page dialog', async ({ context, page }) => {
    await page.goto(`/resources?${new URLSearchParams({ search: resourceTitle })}`);
    const row = page.getByTestId('resources-table').getByRole('row').filter({ hasText: resourceTitle });
    const [editor] = await Promise.all([context.waitForEvent('page'), row.getByText(resourceTitle, { exact: true }).click()]);

    await expect(editor.getByTestId('resource-info-section')).toBeVisible({ timeout: 30_000 });
    const resourceId = Number(new URL(editor.url()).searchParams.get('resourceId'));
    expect(resourceId).toBeGreaterThan(0);
    await editor.getByTestId('user-feedback-trigger').click();
    const editorFeedback = editor.getByRole('dialog', { name: 'Give feedback' });
    await editorFeedback.getByRole('button', { name: /Technical details included/ }).click();
    await expect(editorFeedback.getByText(String(resourceId), { exact: true })).toBeVisible();
    await editor.close();

    await row.getByRole('checkbox').check();
    const setup = page.getByTestId('resources-action-setup-landing-page');
    if (!(await setup.isVisible())) await page.getByTestId('resources-actions-menu-trigger').click();
    await setup.click();
    const landingPage = page.getByTestId('setup-lp-modal-content');
    const feedbackButton = landingPage.getByRole('button', { name: 'Give feedback' });
    // The dialog grows and recentres when its configuration arrives, which moves its buttons.
    await expect(landingPage.getByTestId('setup-lp-modal-editable-fields')).toBeVisible();
    await feedbackButton.click();

    const feedback = page.getByRole('dialog', { name: 'Give feedback' });
    await feedback.getByRole('radio', { name: /Problem/ }).check();
    const message = feedback.getByRole('textbox', { name: 'Your feedback' });
    await message.fill('The preview shows an unexpected result.');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), feedback.getByRole('button', { name: 'Attach screenshots' }).click()]);
    await chooser.setFiles({ name: 'selected.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await message.evaluate((element, base64) => {
        const clipboard = new DataTransfer();
        const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        clipboard.items.add(new File([bytes], 'clipboard.png', { type: 'image/png' }));
        const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        // Firefox filters files out of the ClipboardEvent constructor's DataTransfer.
        Object.defineProperty(event, 'clipboardData', { value: clipboard });
        element.dispatchEvent(event);
    }, png);
    await expect(feedback.getByRole('list', { name: 'Attached screenshots' }).getByRole('listitem')).toHaveCount(2);

    await page.route('**/feedback', (route) =>
        route.fulfill({ status: 202, json: { message: 'Feedback submitted.', feedback_id: 'test-feedback' } }),
    );
    const [submission] = await Promise.all([
        page.waitForRequest((request) => new URL(request.url()).pathname === '/feedback' && request.method() === 'POST'),
        feedback.getByRole('button', { name: 'Send feedback' }).click(),
    ]);
    const body = await new Response(new Uint8Array(submission.postDataBuffer() ?? []), { headers: submission.headers() }).formData();
    expect(JSON.parse(String(body.get('feedback'))).page).toMatchObject({ resource_id: resourceId, path: '/resources' });
    expect(body.getAll('screenshots[]').map((file) => (file instanceof File ? file.name : file))).toEqual(['selected.png', 'clipboard.png']);
    await expect(landingPage).toBeVisible();
    await expect(feedbackButton).toBeFocused();
});

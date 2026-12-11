import { expect, test } from '@playwright/test';

import { warmUpSession } from '../helpers/session-readiness';
import { loginAsTestUser } from '../helpers/test-helpers';

test('UI login and explicit session warmup work when automatic CSRF refreshes abort', async ({ page }) => {
    await page.route('**/sanctum/csrf-cookie', (route) => route.abort('timedout'));

    await Promise.all([
        page.waitForEvent('requestfailed', (request) => new URL(request.url()).pathname === '/sanctum/csrf-cookie'),
        loginAsTestUser(page),
    ]);
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByTestId('unified-dropzone')).toBeVisible();

    // This real request uses the shared authenticated cookie jar; page.route
    // only aborts the application's optional browser-side requests.
    await warmUpSession(page);
    const response = await page.request.get('/api/changelog', { headers: { Accept: 'application/json' } });
    try {
        expect(response.status()).toBe(200);
    } finally {
        await response.dispose();
    }
});

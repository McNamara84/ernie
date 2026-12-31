import { expect } from '@playwright/test';

import { test } from '../fixtures/authenticated';

test('manually reviews a complete draft and persists the change in the Review filter', async ({ page }) => {
    await page.goto('/dashboard');
    const token = await page.locator('meta[name="csrf-token"]').getAttribute('content');
    const headers = { 'X-CSRF-TOKEN': token!, Accept: 'application/json' };
    const types: { id: number; name: string }[] = await (await page.request.get('/api/v1/resource-types/ernie')).json();
    const dataset = types.find((type) => type.name === 'Dataset');
    expect(dataset).toBeDefined();
    const title = `Manual review ${crypto.randomUUID()}`;
    const data = {
        intent: 'save-draft',
        titles: [{ title, titleType: 'main-title' }],
        year: 2026,
        resourceType: dataset!.id,
        accessLevel: 'open',
        authors: [{ type: 'person', firstName: 'Ada', lastName: 'Reviewer', isContact: false, position: 0, affiliations: [] }],
        licenses: ['CC-BY-4.0'],
        descriptions: [{ descriptionType: 'abstract', description: 'A dataset ready for author review.' }],
    };
    const created = await page.request.post('/editor/resources/draft', { headers, data });
    expect(created.status()).toBe(201);
    const { resource } = await created.json();
    try {
        const preview = await page.request.post(`/resources/${resource.id}/landing-page`, {
            headers,
            data: { template: 'default_gfz', status: 'draft' },
        });
        expect(preview.status()).toBe(201);
        const query = new URLSearchParams({ search: title });
        await page.goto(`/resources?${query}`);
        const row = page.getByTestId('resources-table').getByRole('row').filter({ hasText: title });
        const setup = page.getByRole('button', { name: 'Set up landing page', exact: true });
        const dialog = page.getByRole('dialog');
        const toggle = dialog.getByRole('switch', { name: 'Resource in review' });
        await row.getByRole('checkbox').check();
        await setup.click();
        await dialog.getByRole('button', { name: 'Copy preview URL' }).click();
        await expect(toggle).not.toBeChecked();
        await toggle.click();
        await expect(toggle).toBeChecked();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect(row.getByText('Review', { exact: true })).toBeVisible();

        const saved = await page.request.post('/editor/resources/draft', { headers, data: { ...data, resourceId: resource.id } });
        expect((await saved.json()).resource.publicStatus).toBe('review');

        query.set('status[]', 'review');
        await page.goto(`/resources?${query}`);
        await row.getByRole('checkbox').check();
        await setup.click();
        await expect(toggle).toBeChecked();
        await toggle.click();
        await expect(toggle).not.toBeChecked();
        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect(row).toHaveCount(0);

        query.set('status[]', 'draft');
        await page.goto(`/resources?${query}`);
        await expect(row.getByText('Draft', { exact: true })).toBeVisible();
    } finally {
        const removed = await page.request.delete(`/resources/${resource.id}`, { headers, maxRedirects: 0 });
        expect(removed.status()).toBe(302);
    }
});

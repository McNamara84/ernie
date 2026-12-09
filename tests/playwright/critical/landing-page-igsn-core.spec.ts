import { expect, test } from '@playwright/test';

import { LandingPage } from '../helpers/page-objects/LandingPage';

test('downloads validated Core XML whose schema location resolves to the portable schema', async ({ page }) => {
    await new LandingPage(page).goto('playwright-legacy-igsn');
    const metadata = page.getByRole('region', { name: 'Download Metadata' });
    const button = metadata.getByRole('button', { name: 'Download IGSN Core 2.0 metadata as XML' });
    await expect(button).toBeVisible();
    for (const name of ['Format guides', 'IGSN Core schema', 'Schema guide']) {
        await expect(metadata.getByRole('link', { name, exact: true })).toHaveCount(0);
    }
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
    expect(download.suggestedFilename()).toBe('igsn-core-2.0.xml');
    expect(await download.failure()).toBeNull();
    const stream = await download.createReadStream();
    if (!stream) throw new Error('Core XML download has no readable content');
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    const xml = Buffer.concat(chunks).toString('utf8');
    expect(xml).toContain('urn:FAIR-AIMS:Core:1');
    expect(xml).toContain('igsn:identifierType="DOI"');
    expect(xml).not.toContain('playwright-current-repository@example.org');
    const schemaUrl = new URL('/schemas/igsn/2.0/core.xsd', page.url()).href;
    expect(xml).toContain(`xsi:schemaLocation="urn:FAIR-AIMS:Core:1 ${schemaUrl}"`);
    const schema = await page.request.get(schemaUrl);
    expect(schema.ok()).toBeTruthy();
    const schemaXml = await schema.text();
    expect(schemaXml).toContain('schemaLocation="DataCite4.7/metadata.xsd"');
    expect(schemaXml).not.toMatch(/schemaLocation="[A-Za-z]:[\\/]/);

    const dataCite = await page.request.get(new URL('DataCite4.7/metadata.xsd', schema.url()).href);
    expect(dataCite.ok()).toBeTruthy();
    expect(await dataCite.text()).toContain('schemaLocation="include/xml.xsd"');
    const xmlSchema = await page.request.get(new URL('include/xml.xsd', dataCite.url()).href);
    expect(xmlSchema.ok()).toBeTruthy();
    expect(await xmlSchema.text()).toContain('targetNamespace="http://www.w3.org/XML/1998/namespace"');
});

test('shows DataCite downloads on a resource page without the format guide or IGSN Core', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('mandatory-fields-only');
    await landingPage.verifyPageLoaded();
    const metadata = page.getByRole('region', { name: 'Download Metadata' });
    for (const name of ['XML', 'JSON', 'JSON-LD']) {
        await expect(metadata.getByRole('link', { name, exact: true })).toBeVisible();
    }
    await expect(metadata.getByRole('link', { name: 'Format guides' })).toHaveCount(0);
    await expect(page.getByText('IGSN Core 2.0 XML', { exact: true })).toHaveCount(0);
});

test('shows Core validation errors without navigation or a download', async ({ page }) => {
    await new LandingPage(page).goto('playwright-legacy-igsn');
    await page.route('**/metadata/igsn-core-2.0.xml', (route) =>
        route.fulfill({
            status: 422,
            contentType: 'application/json',
            json: { code: 'igsn_core_metadata_incomplete', fields: ['publication_year'] },
        }),
    );
    await page.getByRole('button', { name: 'Download IGSN Core 2.0 metadata as XML' }).click();
    await expect(page.getByRole('alert')).toContainText('Add a valid publication year.');
    await expect(page).toHaveURL(/playwright-legacy-igsn$/);
});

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

test('shows visitors a neutral Core validation error without navigation or a download', async ({ page }) => {
    await new LandingPage(page).goto('playwright-legacy-igsn');
    await page.route('**/metadata/igsn-core-2.0.xml', (route) =>
        route.fulfill({
            status: 422,
            contentType: 'application/json',
            json: { code: 'igsn_core_metadata_incomplete', fields: ['publication_year'] },
        }),
    );
    await page.getByRole('button', { name: 'Download IGSN Core 2.0 metadata as XML' }).click();
    await expect(page.getByRole('alert')).toHaveText('This sample cannot be exported as IGSN Core yet. Required metadata is missing or unsupported.');
    await expect(page).toHaveURL(/playwright-legacy-igsn$/);
});

const LEGACY_IGSN = '10273/GFBNO7002EXZ3001';
const FIXTURE_TITLE = 'Playwright: Legacy IGSN Identity and Repository Contact';

test.describe('Legacy IGSN identity and repository contact', () => {
    test('keeps both repository contact buttons inside the card at desktop and mobile widths', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await new LandingPage(page).goto('playwright-legacy-igsn');
        const card = page.getByRole('region', { name: 'Repositories' });
        await expect(card).toBeVisible();
        await page.evaluate(() => document.fonts.ready);

        for (const width of [320, 639, 640, 1023, 1280, 1024]) {
            await page.setViewportSize({ width, height: 900 });
            await card.scrollIntoViewIfNeeded();
            for (const type of ['current', 'original']) {
                const button = card.getByRole('button', { name: `Contact ${type} repository`, exact: true });
                await expect(button).toBeVisible();

                // A partially clipped button still passes toBeVisible().
                const overflow = await button.evaluate((element) => {
                    const box = element.getBoundingClientRect();
                    const field = element.closest('dd')!.getBoundingClientRect();
                    const section = element.closest('section')!;
                    const bounds = section.getBoundingClientRect();
                    const style = getComputedStyle(section);
                    return Math.max(
                        field.left - box.left,
                        box.right - field.right,
                        field.top - box.top,
                        box.bottom - field.bottom,
                        bounds.left + parseFloat(style.paddingLeft) - box.left,
                        box.right - (bounds.right - parseFloat(style.paddingRight)),
                        element.scrollWidth - element.clientWidth,
                        element.scrollHeight - element.clientHeight,
                    );
                });
                expect(overflow, `${type} contact overflow at ${width}px`).toBeLessThanOrEqual(1);
            }
        }

        for (const type of ['current', 'original']) {
            const label = `Contact ${type} repository`;
            const button = card.getByRole('button', { name: label, exact: true });
            await expect(button).toHaveText('');
            await expect(button.locator('svg')).toBeVisible();
            await button.focus();
            await expect(page.getByRole('tooltip')).toHaveText(label);
            await button.press('Escape');
            await expect(page.getByRole('tooltip')).toBeHidden();
        }
    });

    test('links the legacy Handle, protects repository addresses and submits only a valid contact form', async ({ page }) => {
        const landingPage = new LandingPage(page);
        await landingPage.goto('playwright-legacy-igsn');
        await landingPage.verifyPageLoaded();

        const legacyLink = page.getByRole('link', { name: LEGACY_IGSN });
        await expect(legacyLink).toHaveAttribute('href', `https://hdl.handle.net/${LEGACY_IGSN}`);
        await expect(legacyLink).not.toHaveAttribute('href', /igsn\.org\/10273\//);

        const html = await page.content();
        expect(html).not.toContain('playwright-current-repository@example.org');
        expect(html).not.toContain('playwright-original-repository@example.org');

        const currentButton = page.getByRole('button', { name: 'Contact current repository' });
        const originalButton = page.getByRole('button', { name: 'Contact original repository' });
        await expect(currentButton).toBeVisible();
        await expect(originalButton).toBeVisible();

        let submittedBody: Record<string, unknown> | null = null;
        await page.route('**/playwright-legacy-igsn/contact', async (route) => {
            submittedBody = route.request().postDataJSON() as Record<string, unknown>;
            await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message: 'ok' }) });
        });

        await currentButton.click();
        const dialog = page.getByRole('dialog', { name: 'Contact Request' });
        const submit = dialog.getByRole('button', { name: 'Send Message' });
        await submit.click();
        for (const name of ['Your name *', 'Your email *', 'Message *']) {
            const field = dialog.getByRole('textbox', { name, exact: true });
            await expect(field).toMatchAriaSnapshot(`- textbox "${name}" [required]`);
            await expect(field.and(dialog.locator(':invalid'))).toBeVisible();
        }
        expect(submittedBody).toBeNull();

        await dialog.getByLabel(/Your name/).fill('Playwright User');
        const email = dialog.getByLabel(/Your email/);
        await email.fill('invalid-email');
        await dialog.getByRole('textbox', { name: 'Message *', exact: true }).fill('Please provide more information about this physical sample.');
        await submit.click();
        expect(await email.evaluate((input: HTMLInputElement) => input.validity.typeMismatch)).toBe(true);
        expect(submittedBody).toBeNull();

        await email.fill('sender@example.org');
        await submit.click();

        await expect(page.getByText('Message sent successfully!')).toBeVisible();
        expect(submittedBody).toMatchObject({
            send_to_all: false,
            repository_contact_type: 'current',
            resource_creator_id: null,
            resource_contributor_id: null,
        });
        expect(submittedBody).not.toHaveProperty('recipient_email');
        await expect(dialog).toBeHidden();
    });

    test('finds the published sample through its legacy identity Handle', async ({ page }) => {
        await page.goto(`/igsn-search?q=${encodeURIComponent(LEGACY_IGSN)}`);

        await expect(page.getByTestId('portal-results-list').first()).toBeVisible();
        await expect(page.getByText(FIXTURE_TITLE, { exact: true }).first()).toBeVisible();
    });
});

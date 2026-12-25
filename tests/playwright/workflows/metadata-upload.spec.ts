import { readFileSync } from 'node:fs';

import { expect } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

import { test } from '../fixtures/authenticated';
import { fillEditorTitle } from '../helpers/editor-title';
import { navigateWithTlsRetry } from '../helpers/navigation';
import { expectRelatedWorkIdentifiers, openRelatedWorkSection, saveRelatedWorkDraft } from '../helpers/related-work-editor';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveDatasetExample(filename: string): string {
    return path.resolve(__dirname, '..', '..', 'pest', 'dataset-examples', filename);
}

test.describe('XML Upload', () => {
    test.beforeEach(async ({ page }) => {
        await navigateWithTlsRetry(page, '/dashboard', { waitUntil: 'domcontentloaded' });
    });

    test('uploads XML file, shows confirmation, and opens editor with populated form', async ({ page }) => {
        await expect(page.getByTestId('unified-dropzone')).toBeVisible();

        const fileInput = page.getByTestId('unified-file-input');
        const xmlFilePath = resolveDatasetExample('datacite-xml-example-full-v4.xml');
        const [uploadResponse] = await Promise.all([
            // The full XML fixture performs real parsing and draft persistence;
            // use the same backend budget as the critical XML smoke test.
            page.waitForResponse(
                (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/dashboard/upload-xml',
                { timeout: 30000 },
            ),
            fileInput.setInputFiles(xmlFilePath),
        ]);
        expect(uploadResponse.status()).toBe(200);
        const result = await uploadResponse.json();
        expect(result.success).toBe(true);
        expect(Number.isSafeInteger(result.resourceId)).toBe(true);
        expect(result.resourceId).toBeGreaterThan(0);

        await expect(page.getByTestId('dropzone-success-state')).toBeVisible({ timeout: 10000 });
        await expect(page.getByTestId('dropzone-success-alert')).toContainText('DataCite upload complete');
        await expect(page).toHaveURL(/\/dashboard/);

        await page.getByRole('button', { name: /open in editor/i }).click();
        await page.waitForURL(/\/editor/, { timeout: 10000 });

        const currentUrl = page.url();
        expect(currentUrl).toMatch(/resourceId=\d+/);

        const urlParams = new URLSearchParams(currentUrl.split('?')[1] || '');
        const resourceId = urlParams.get('resourceId');
        expect(resourceId).toBeTruthy();
        expect(resourceId).toMatch(/^\d+$/);
        expect(resourceId).toBe(String(result.resourceId));
        // Verify editor page loaded successfully with form fields
        // Check for DOI input field (id="doi"), which is unique and stable
        await expect(page.locator('#doi')).toBeVisible();

        // Verify form has loaded by checking for Year field (has id="year")
        await expect(page.locator('#year')).toBeVisible();
        await expect(page.locator('#year')).toHaveValue('2009');
        await expect(page.getByTestId('main-title-input')).toHaveValue('Test Dataset Software');
    });

    test('keeps related identifiers without a type for the curator and names the ones it cannot import', async ({ page }) => {
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns="http://datacite.org/schema/kernel-4">
    <titles><title>Untyped related identifiers</title></titles>
    <publicationYear>2026</publicationYear>
    <relatedIdentifiers>
        <relatedIdentifier relatedIdentifierType="" relationType="References">hdl:20.500.12345/abc</relatedIdentifier>
        <relatedIdentifier relatedIdentifierType="Handle" relationType="">20.500.12345/no-relation</relatedIdentifier>
    </relatedIdentifiers>
</resource>`;
        await page.getByTestId('unified-file-input').setInputFiles({ name: 'elmo.xml', mimeType: 'application/xml', buffer: Buffer.from(xml, 'utf-8') });

        const notice = page.getByTestId('related-identifier-import-notice');
        await expect(notice).toBeVisible({ timeout: 30000 });
        await expect(notice).toContainText('1 related identifier was not imported');
        await expect(notice.getByRole('listitem')).toHaveText(['Entry 2 (20.500.12345/no-relation): The relation type is missing.']);
        await expect(notice).toContainText('1 related identifier has no recognized type.');

        await page.getByRole('button', { name: /open in editor/i }).click();
        await page.waitForURL(/\/editor\?resourceId=\d+/);
        const section = await openRelatedWorkSection(page);
        await expectRelatedWorkIdentifiers(section.getByTestId(/^related-work-\d+-identifier-input$/), ['hdl:20.500.12345/abc']);
        await expect(section.getByTestId('identifier-type-badge')).toHaveText('Incomplete: type missing');

        await section.getByRole('combobox', { name: 'Type', exact: true }).click();
        await page.getByRole('option', { name: 'Handle', exact: true }).click();
        await expect(section.getByTestId('identifier-type-badge')).toHaveText('Handle');
        const { submitted } = await saveRelatedWorkDraft(page);
        expect(submitted.relatedIdentifiers).toEqual([
            expect.objectContaining({ identifier: 'hdl:20.500.12345/abc', identifierType: 'Handle', relationType: 'References' }),
        ]);

        await page.reload();
        await expect((await openRelatedWorkSection(page)).getByTestId('identifier-type-badge')).toHaveText('Handle');
    });

    test('shows the upload error on the dashboard for invalid XML', async ({ page }) => {
        await expect(page.getByTestId('unified-dropzone')).toBeVisible();

        const fileInput = page.getByTestId('unified-file-input');

        // Create temporary invalid XML file
        const invalidXml = '<invalid>Not a proper DataCite XML</invalid>';
        const buffer = Buffer.from(invalidXml, 'utf-8');

        const [uploadResponse] = await Promise.all([
            page.waitForResponse(
                (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/dashboard/upload-xml',
            ),
            fileInput.setInputFiles({ name: 'invalid.xml', mimeType: 'application/xml', buffer }),
        ]);
        expect(uploadResponse.status()).toBe(422);
        const result = await uploadResponse.json();
        expect(result.success).toBe(false);
        expect(result.error.code).toBeTruthy();
        await expect(page.getByTestId('dropzone-error-state')).toBeVisible();
        await expect(page.getByTestId('dropzone-error-alert')).toContainText(result.message);
        await expect(page).toHaveURL(/\/dashboard/);
    });

    for (const format of ['xml', 'json'] as const) {
        test('retains instrument names and PIDs after ' + format + ' upload, local resolution, save and reload', async ({ page }) => {
            // Fixed local-registry responses isolate this browser workflow from
            // the installation's vocabulary. Pest covers real import/resolution.
            const snapshot = JSON.parse(readFileSync(path.resolve(__dirname, '../../pest/Fixtures/pid4inst/issue-1498.json'), 'utf8'));
            const records = snapshot.data as {
                pid: string;
                pidType: string;
                name: string;
                lookupIdentifiers?: { value: string; type: string; source: string }[];
            }[];
            await page.route('**/editor/instruments/resolve', async (route) => {
                const submitted = route.request().postDataJSON().instruments as { pid: string; pidType: string; name: string }[];
                await route.fulfill({
                    json: {
                        instruments: submitted.map((instrument) => {
                            const record = records.find((entry) => entry.pid === instrument.pid)!;
                            return {
                                ...instrument,
                                name: record.name,
                                resolution: record.lookupIdentifiers
                                    ? { status: 'identifier_conflict', identifiers: record.lookupIdentifiers }
                                    : { status: 'matched' },
                            };
                        }),
                    },
                });
            });
            await page.route('**/api/v1/vocabularies/pid-availability', (route) => route.fulfill({ json: { pid4inst: { available: true } } }));
            await page.route('**/vocabularies/pid4inst-instruments', (route) => route.fulfill({ json: snapshot }));
            const file =
                format === 'xml'
                    ? resolveDatasetExample('issue-1498-used-instruments.xml')
                    : {
                          name: 'issue1498.json',
                          mimeType: 'application/json',
                          buffer: Buffer.from(
                              JSON.stringify({
                                  data: {
                                      attributes: {
                                          titles: [{ title: 'Instrument import regression' }],
                                          creators: [{ name: 'Example, Author' }],
                                          publisher: { name: 'Test Publisher' },
                                          publicationYear: 2026,
                                          types: { resourceTypeGeneral: 'Dataset' },
                                          relatedIdentifiers: records.map((record) => ({
                                              relatedIdentifier: record.pid,
                                              relatedIdentifierType: 'Handle',
                                              relationType: 'IsCollectedBy',
                                          })),
                                      },
                                  },
                              }),
                          ),
                      };
            const upload = page.waitForResponse(
                (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/dashboard/upload-' + format,
            );
            await page.getByTestId('unified-file-input').setInputFiles(file);
            expect((await upload).status()).toBe(200);
            await page.getByRole('button', { name: /open in editor/i }).click();
            await page.waitForURL(/\/editor\?resourceId=\d+/);
            for (let cycle = 0; cycle < 2; cycle++) {
                const trigger = page.getByTestId('used-instruments-accordion-trigger');
                if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
                const section = page.getByTestId('used-instruments-section');
                if (cycle === 1) {
                    for (const record of records) await expect(section.getByRole('heading', { name: record.name, exact: true })).toBeVisible();
                }
                // Enabled once PID4INST is available and the routed instrument list has loaded.
                await expect(section.getByRole('combobox', { name: 'Add Instrument' })).toBeEnabled();
                const resolution = page.waitForResponse(
                    (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/editor/instruments/resolve',
                );
                // Other editor sections can still shift this button during a pointer
                // click. Native keyboard activation keeps this data workflow stable.
                const resolveButton = section.getByRole('button', { name: 'Resolve names again' });
                await expect(resolveButton).toBeEnabled();
                await resolveButton.press('Enter');
                expect((await resolution).status()).toBe(200);
                for (const record of records) {
                    await expect(section.getByRole('heading', { name: record.name, exact: true })).toBeVisible();
                    await expect(section.getByRole('link', { name: 'Handle: ' + record.pid })).toHaveAttribute(
                        'href',
                        'https://hdl.handle.net/' + record.pid,
                    );
                }
                await expect(
                    section.getByText('B2INST lists different identifiers for this instrument. The imported PID has been retained.'),
                ).toBeVisible();
                if (cycle === 0) {
                    const saved = page.waitForResponse(
                        (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/editor/resources/draft',
                    );
                    await page.getByTestId('save-draft-button').click();
                    const response = await saved;
                    expect(response.status()).toBe(200);
                    expect(
                        response
                            .request()
                            .postDataJSON()
                            .instruments.map((instrument: { pid: string }) => instrument.pid),
                    ).toEqual(records.map((record) => record.pid));
                    await page.reload();
                }
            }
        });
    }

    for (const format of ['xml', 'json'] as const) {
        test(`keeps standalone contact contributors after ${format} upload, draft save and reload`, async ({ page }) => {
            const author = { name: 'Author, Anna', nameType: 'Personal', givenName: 'Anna', familyName: 'Author' };
            const contact = { name: 'Contact, Chris', nameType: 'Personal', givenName: 'Chris', familyName: 'Contact' };
            const file =
                format === 'xml'
                    ? resolveDatasetExample('issue-1496-contact-persons.xml')
                    : {
                          name: 'issue-1496.json',
                          mimeType: 'application/json',
                          buffer: Buffer.from(
                              JSON.stringify({
                                  data: {
                                      attributes: {
                                          titles: [{ title: 'Issue 1496 contact persons' }],
                                          creators: [author],
                                          contributors: [
                                              { ...author, contributorType: 'ContactPerson' },
                                              { ...contact, contributorType: 'ContactPerson' },
                                          ],
                                          publicationYear: '2026',
                                          publisher: { name: 'GFZ Data Services' },
                                          types: { resourceTypeGeneral: 'Dataset' },
                                      },
                                  },
                              }),
                          ),
                      };
            const [upload] = await Promise.all([
                page.waitForResponse(
                    (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === `/dashboard/upload-${format}`,
                ),
                page.getByTestId('unified-file-input').setInputFiles(file),
            ]);
            expect(upload.status()).toBe(200);
            await page.getByRole('button', { name: /open in editor/i }).click();
            await page.waitForURL(/\/editor\?resourceId=\d+/);

            for (let cycle = 0; cycle < 2; cycle++) {
                for (const section of ['Authors', 'Contributors']) {
                    const trigger = page.locator('[data-slot="accordion-trigger"]', { hasText: new RegExp(section, 'i') }).first();
                    if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
                        await trigger.click();
                    }
                }
                await expect(page.getByTestId('author-0-fields-grid').getByLabel('First name')).toHaveValue('Anna');
                await expect(page.getByTestId('author-1-fields-grid')).toHaveCount(0);
                await expect(page.getByTestId('author-0-contact-field').getByRole('checkbox')).toBeChecked();
                await expect(page.getByTestId('contributor-0-roles-input')).toHaveValue('Contact Person');
                await expect(page.getByTestId('contributor-1-roles-input')).toHaveCount(0);
                const contributors = page.getByRole('region', { name: /^Contributors/ });
                await expect(contributors.getByLabel('First name', { exact: true })).toHaveValue('Chris');
                await expect(contributors.getByRole('textbox', { name: /^Email/ })).toHaveValue(format === 'xml' ? 'chris@example.org' : '');
                if (format === 'xml') {
                    await expect(contributors.getByLabel('Website', { exact: true })).toHaveValue('https://example.org/chris');
                }
                if (cycle === 0) {
                    const saved = page.waitForResponse(
                        (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/editor/resources/draft',
                    );
                    await page.getByTestId('save-draft-button').click();
                    expect((await saved).status()).toBe(200);
                    await page.reload();
                }
            }
        });
    }
});

function xmlFile(title: string) {
    return {
        name: 'metadata.xml',
        mimeType: 'application/xml',
        buffer: Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<resource xmlns="http://datacite.org/schema/kernel-4">
  <titles><title>${title}</title><title titleType="Subtitle">Imported subtitle</title></titles>
  <creators><creator><creatorName nameType="Personal">Doe, Jane</creatorName></creator></creators>
  <publicationYear>2024</publicationYear>
</resource>`),
    };
}

test.describe('Editor and resource list metadata uploads', () => {
    test.beforeEach(async ({ page }) => {
        test.setTimeout(240_000);
        page.setDefaultNavigationTimeout(60_000);
    });

    test('adds XML to a new editor without replacing typed data and persists the draft', async ({ page }) => {
        await navigateWithTlsRetry(page, '/editor', { waitUntil: 'domcontentloaded' });
        const title = `Typed title ${Date.now()}`;
        await expect(page.getByTestId('main-title-input')).toBeVisible({ timeout: 60_000 });
        await fillEditorTitle(page.getByTestId('main-title-input'), title);
        await page.getByTestId('editor-metadata-file-input').setInputFiles(xmlFile('Different imported title'));
        await expect(page.getByTestId('editor-metadata-upload').getByRole('status')).toContainText('metadata.xml was added');
        await expect(page.getByTestId('main-title-input')).toHaveValue(title);
        await expect(page.locator('#year')).toHaveValue('2024');

        const saveResponsePromise = page.waitForResponse(
            (response) => response.url().endsWith('/editor/resources/draft') && response.request().method() === 'POST',
        );
        await page.getByTestId('save-draft-button').click();
        const saveResponse = await saveResponsePromise;
        expect(saveResponse.ok()).toBeTruthy();
        expect(saveResponse.request().postDataJSON()).toMatchObject({
            titles: [
                { title, titleType: 'main-title' },
                { title: 'Imported subtitle', titleType: 'subtitle' },
            ],
            year: 2024,
        });

        const saved = (await saveResponse.json()) as { resource: { id: number } };
        await navigateWithTlsRetry(page, `/editor?resourceId=${saved.resource.id}`, { waitUntil: 'domcontentloaded' });
        await expect(page.getByTestId('main-title-input')).toHaveValue(title, { timeout: 60_000 });
        await expect(page.locator('#year')).toHaveValue('2024');
        await expect(page.getByTestId('editor-metadata-upload')).toHaveCount(0);
    });

    test('opens a new draft in the editor after XML upload from the resource list', async ({ page }) => {
        const title = `List upload ${Date.now()}`;
        await navigateWithTlsRetry(page, '/resources', { waitUntil: 'domcontentloaded' });
        await page.getByTestId('resources-xml-upload-input').setInputFiles(xmlFile(title));
        await expect(page).toHaveURL(/\/editor\?resourceId=\d+/, { timeout: 30_000 });
        await expect(page.getByTestId('main-title-input')).toHaveValue(title, { timeout: 60_000 });
    });
});

for (const format of ['xml', 'json'] as const) {
    test(`sorts a saved ${format.toUpperCase()} upload on its first editor opening`, async ({ page }) => {
        test.setTimeout(240_000);
        const title = `Uploaded related works ${format} ${Date.now()}`;
        const records = [
            { relatedIdentifier: 'ark:/12345/z', relatedIdentifierType: 'ARK', relationType: 'Cites' },
            { relatedIdentifier: 'ark:/12345/a', relatedIdentifierType: 'ARK', relationType: 'References' },
            { relatedIdentifier: 'ark:/12345/empty', relatedIdentifierType: 'ARK', relationType: 'Documents' },
        ];
        await page.goto('/dashboard');
        const uploaded = page.waitForResponse(
            (response) => new URL(response.url()).pathname === `/dashboard/upload-${format}` && response.request().method() === 'POST',
        );
        await page.getByTestId('unified-file-input').setInputFiles({
            name: `works.${format}`,
            mimeType: format === 'xml' ? 'application/xml' : 'application/json',
            buffer: Buffer.from(
                format === 'xml'
                    ? `<?xml version="1.0"?><resource xmlns="http://datacite.org/schema/kernel-4"><titles><title>${title}</title></titles><creators><creator><creatorName>Example, Author</creatorName></creator></creators><publicationYear>2026</publicationYear><relatedIdentifiers>${records.map((record) => `<relatedIdentifier relatedIdentifierType="${record.relatedIdentifierType}" relationType="${record.relationType}">${record.relatedIdentifier}</relatedIdentifier>`).join('')}</relatedIdentifiers></resource>`
                    : JSON.stringify({
                          data: {
                              attributes: {
                                  titles: [{ title }],
                                  creators: [{ name: 'Example, Author', nameType: 'Personal' }],
                                  publisher: { name: 'Playwright Publisher' },
                                  publicationYear: '2026',
                                  types: { resourceTypeGeneral: 'Dataset', resourceType: 'Dataset' },
                                  relatedIdentifiers: records,
                              },
                          },
                      }),
            ),
        });
        const response = await uploaded;
        expect(response.ok()).toBeTruthy();
        const { resourceId } = await response.json();
        // Arrange persisted labels through the real draft endpoint, avoiding external citation lookups.
        const token = await page.locator('meta[name="csrf-token"]').getAttribute('content');
        const labeled = await page.request.post('/editor/resources/draft', {
            headers: { 'X-CSRF-TOKEN': token!, Accept: 'application/json' },
            data: {
                resourceId,
                intent: 'save-draft',
                titles: [{ title, titleType: 'main-title' }],
                relatedIdentifiers: records.map((record, index) => ({
                    identifier: record.relatedIdentifier,
                    identifierType: record.relatedIdentifierType,
                    relationType: record.relationType,
                    ...(index < 2 ? { citationLabel: index === 0 ? 'Zulu' : 'Alpha' } : {}),
                })),
            },
        });
        expect(labeled.ok()).toBeTruthy();
        await page.getByRole('button', { name: /Open in Editor/i }).click();
        await expect(page.getByTestId('main-title-input')).toHaveValue(title, { timeout: 60_000 });
        const section = await openRelatedWorkSection(page);
        await expectRelatedWorkIdentifiers(section.getByTestId(/related-work-\d+-identifier-input/), [
            records[2].relatedIdentifier,
            records[1].relatedIdentifier,
            records[0].relatedIdentifier,
        ]);
        const saved = await saveRelatedWorkDraft(page);
        expect(saved.submitted.relatedIdentifiers.map((work: { identifier: string }) => work.identifier)).toEqual(
            records.map(({ relatedIdentifier }) => relatedIdentifier),
        );
    });
}

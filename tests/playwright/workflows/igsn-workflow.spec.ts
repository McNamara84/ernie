import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect, type Locator, mergeTests, type Page, test as base } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

import { TEST_USER_EMAIL, TEST_USER_PASSWORD } from '../constants';
import { test as authenticated } from '../fixtures/authenticated';
import { LoginPage } from '../helpers/page-objects/LoginPage';

/**
 * IGSN Workflow Tests
 *
 * Tests the complete IGSN workflow:
 * 1. Upload CSV files via dashboard dropzone
 * 2. Verify data appears in /igsns table
 * 3. Verify data is correctly stored in database
 * 4. Export registered IGSNs as DataCite JSON and JSON-LD
 *
 * Each test uses CSV fixtures with its own unique IGSNs.
 * Parallel deletion/export and repeated runs must not share mutable resources.
 * The duplicate scenario deliberately uploads its own payload twice.
 */

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveDatasetExample(filename: string): string {
    return path.resolve(__dirname, '..', '..', 'pest', 'dataset-examples', filename);
}
async function openIgsnListAfterDashboardUpload(page: Page): Promise<void> {
    await expect(page.getByTestId('dropzone-success-state')).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('dropzone-success-alert')).toContainText('IGSN import complete');
    await page.getByRole('button', { name: /view igsns/i }).click();
    await page.waitForURL(/\/igsns/, { timeout: 30000 });
}

const newestIgsnsPath = '/igsns?sort=id&direction=desc&per_page=10';

async function openIgsnHierarchy(page: Page): Promise<void> {
    await page.goto(newestIgsnsPath);
    await expect(page.getByRole('radio', { name: 'List', exact: true })).toBeChecked();
    const hierarchy = page.getByRole('radio', { name: 'Hierarchy', exact: true });
    await Promise.all([page.waitForURL((url) => url.searchParams.get('view') === 'hierarchy'), hierarchy.click()]);
    await expect(hierarchy).toBeChecked();
    await expect(page.getByText('Top-level samples per page')).toBeVisible();
}

async function exportIgsnMetadataThroughUi(page: Page, exportButton: Locator, format: 'json' | 'jsonld') {
    const exportPath = new RegExp(`^/igsns/\\d+/export/${format}$`);
    const exportResponsePromise = page.waitForResponse(
        (response) => {
            const url = new URL(response.url());
            return response.request().method() === 'GET' && exportPath.test(url.pathname);
        },
        { timeout: 30000 },
    );

    await exportButton.click();

    const exportResponse = await exportResponsePromise;
    const responseText = await exportResponse.text();

    expect(exportResponse.ok(), `Expected successful IGSN ${format} export, got ${exportResponse.status()}: ${responseText}`).toBeTruthy();

    return {
        exportResponse,
        jsonData: JSON.parse(responseText),
    };
}

// Test data from the CSV files for verification
const DOVE_CSV_DATA = {
    filename: '20260116_TEST_ICDP5068-DOVE-v2-Parent-Boreholes.csv',
    igsn: 'ICDP5068EH50001',
    name: '5068_1_A',
    title: 'IGSN ICDP5068EH50001 (5068_1_A) Borehole: Sediment (Quaternary) of the ICDP 5068_DOVE project, site 5068_1, near Winterstettenstadt, Germany',
    sampleType: 'Borehole',
    material: 'Sediment',
    collectionStartDate: '2021-04-12',
    collectionEndDate: '2021-05-05',
    latitude: '47.9998028',
    longitude: '9.7486417',
    country: 'Germany',
    city: 'Winterstettenstadt',
};

const DIVE_CSV_DATA = {
    filename: '20260116_TEST_ICDP5071-DIVE-Parent-Boreholes.csv',
    igsn: 'ICDP5071EH10001',
    name: '5071_1_A',
    title: "IGSN ICDP5071EH10001 (5071_1_A): Borehole: Rock of the ICDP DIVE Project, Site: Megolo (Val d'Ossola), near Verbano-Cusio-Ossola, Italy",
    sampleType: 'Borehole',
    material: 'Rock',
    collectionStartDate: '2023-11-13',
    collectionEndDate: '2024-03-27',
    latitude: '46.1113889',
    longitude: '8.3091667',
    country: 'Italy',
    city: 'Verbano-Cusio-Ossola',
};

type CsvFixture = {
    igsn: string;
    suffix: string;
    file: { name: string; mimeType: string; buffer: Buffer };
};

const csvUploadPath = '/dashboard/upload-igsn-csv';

async function uploadCsvThroughUi(page: Page, file: CsvFixture['file']) {
    const [response] = await Promise.all([
        page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === csvUploadPath),
        page.getByTestId('unified-file-input').setInputFiles(file),
    ]);
    return response;
}

function isolatedCsv(original: { filename: string; igsn: string }, suffix: string): CsvFixture {
    const igsn = original.igsn + suffix;
    // Keep every CSV field and its embedded descriptions/relations intact;
    // replace only this sample's identifier, including its occurrence in title.
    const contents = readFileSync(resolveDatasetExample(original.filename), 'utf8');
    return {
        igsn,
        suffix,
        file: {
            name: original.filename,
            mimeType: 'text/csv',
            buffer: Buffer.from(contents.replaceAll(original.igsn, igsn)),
        },
    };
}

async function findImportedSample(page: Page, sample: CsvFixture, expectedSamples = 1): Promise<Locator> {
    // Both samples from a batch share this suffix, even when other workers import at the same time.
    await page.getByRole('searchbox', { name: 'Search IGSNs by IGSN or title' }).fill(sample.suffix);
    await expect(page).toHaveURL((url) => url.searchParams.get('search') === sample.suffix);
    const rows = page.getByRole('table').locator('tbody tr');
    await expect(rows).toHaveCount(expectedSamples);
    const row = rows.filter({ has: page.getByRole('cell', { name: sample.igsn, exact: true }) });
    await expect(row).toBeVisible();
    return row;
}

async function prepareRegistrationSample(page: Page, sample: CsvFixture, expectedSamples = 1): Promise<Locator> {
    await page.goto('/dashboard');
    await page.getByTestId('unified-file-input').setInputFiles(sample.file);
    await openIgsnListAfterDashboardUpload(page);
    const row = await findImportedSample(page, sample, expectedSamples);
    await createRegistrationLandingPage(page, row);
    return row;
}

async function createRegistrationLandingPage(page: Page, row: Locator): Promise<void> {
    await row.getByRole('button', { name: 'Setup Landing Page' }).click();
    const dialog = page.getByRole('dialog');
    const [creation] = await Promise.all([
        page.waitForResponse(
            (response) => response.request().method() === 'POST' && /^\/resources\/\d+\/landing-page$/.test(new URL(response.url()).pathname),
        ),
        dialog.getByRole('button', { name: 'Create Preview' }).click(),
    ]);
    expect(creation.status()).toBe(201);
    await expect(dialog.getByRole('button', { name: 'Update', exact: true })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(row.getByRole('button', { name: 'Register at DataCite' })).toBeEnabled();
}

async function openReviewPreview(page: Page, row: Locator): Promise<Page> {
    await row.getByRole('button', { name: 'Setup Landing Page' }).click();
    const setup = page.getByRole('dialog');
    await setup.getByRole('switch', { name: 'Resource in review' }).click();
    await expect(setup.getByRole('switch', { name: 'Resource in review' })).toBeChecked();
    await setup.getByRole('button', { name: 'Cancel', exact: true }).click();
    const popup = page.context().waitForEvent('page');
    await row.getByRole('button', { name: /Review - Click to open preview page/i }).click();
    return popup;
}

const samples = base.extend<{ sampleSuffix: string; doveCsv: CsvFixture; diveCsv: CsvFixture }>({
    // Playwright requires an object pattern for dependency-free fixtures.
    // eslint-disable-next-line no-empty-pattern
    sampleSuffix: async ({}, provide) => {
        await provide(randomUUID().replaceAll('-', '').toUpperCase());
    },
    doveCsv: async ({ sampleSuffix }, provide) => {
        await provide(isolatedCsv(DOVE_CSV_DATA, sampleSuffix));
    },
    diveCsv: async ({ sampleSuffix }, provide) => {
        await provide(isolatedCsv(DIVE_CSV_DATA, sampleSuffix));
    },
});

const test = mergeTests(samples, authenticated);

test.describe('IGSN Workflow', () => {
    test('browses and searches a three-level IGSN hierarchy imported from CSV', async ({ page, sampleSuffix }) => {
        await page.goto('/dashboard');
        const root = `ROOT-${sampleSuffix}`;
        const section = `SECTION-${sampleSuffix}`;
        const leaf = `ARCHIVE-${sampleSuffix}`;
        const csv = [
            'igsn|name|title|parent_igsn|material|collector',
            `${leaf}|AS-1|Archive split|${section}|Rock|Fixture, Jo`,
            `${section}|CORE-1|Core section|${root}|Rock|Fixture, Jo`,
            `${root}|BORE-1|Borehole core||Rock|Fixture, Jo`,
        ].join('\n');
        await page.getByTestId('unified-file-input').setInputFiles({
            name: 'sample-family.csv',
            mimeType: 'text/csv',
            buffer: Buffer.from(csv),
        });
        await openIgsnListAfterDashboardUpload(page);

        await openIgsnHierarchy(page);

        const expandRoot = page.getByRole('button', { name: `Expand children of ${root}` });
        await expect(page.getByText(section, { exact: true })).toHaveCount(0);
        await expandRoot.press('Enter');
        await page.getByRole('button', { name: `Expand children of ${section}` }).click();
        const selectLeaf = page.getByRole('checkbox', { name: `Select ${leaf}` });
        await selectLeaf.check();
        await expect(selectLeaf).toBeChecked();
        await page.getByRole('button', { name: `Collapse children of ${root}` }).click();
        await expect(selectLeaf).toHaveCount(0);
        await expandRoot.click();
        await expect(selectLeaf).not.toBeChecked();

        await page.getByRole('searchbox', { name: 'Search IGSNs by IGSN or title' }).fill(leaf);
        await expect(page).toHaveURL((url) => url.searchParams.get('search') === leaf && url.searchParams.get('view') === 'hierarchy');
        await expect(page.getByText('1 match · 2 parent samples shown for context')).toBeVisible();
        await expect(page.getByText('Context', { exact: true })).toHaveCount(2);
        await expect(page.getByRole('checkbox', { name: `Select ${root}` })).toHaveCount(0);
        await expect(selectLeaf).toBeVisible();

        await page.goto(newestIgsnsPath);
        await expect(page.getByRole('radio', { name: 'Hierarchy' })).toBeChecked();
        await expect(page.getByRole('button', { name: `Expand children of ${root}` })).toBeVisible();
    });

    test('can upload DOVE CSV file and see data in /igsns table', async ({ page, doveCsv }) => {
        // Navigate to dashboard
        await page.goto('/dashboard');

        // Find the unified dropzone and upload CSV
        const fileInput = page.getByTestId('unified-file-input');
        const csvFile = doveCsv.file;
        await fileInput.setInputFiles(csvFile);
        await openIgsnListAfterDashboardUpload(page);

        // Verify the IGSN is displayed in the table (use exact match in IGSN column)
        // The IGSN appears in both IGSN column and title column, use getByRole for precision
        const igsnCell = page.getByRole('cell', { name: doveCsv.igsn, exact: true }).first();
        await expect(igsnCell).toBeVisible({ timeout: 10000 });
        await expect(page.getByRole('button', { name: 'Import all IGSNs', exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Import single IGSN', exact: true })).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Import by community', exact: true })).toHaveCount(0);

        // Verify sample type (appears only once per row in its column)
        await expect(page.getByRole('cell', { name: DOVE_CSV_DATA.sampleType }).first()).toBeVisible();

        // Verify material
        await expect(page.getByRole('cell', { name: DOVE_CSV_DATA.material }).first()).toBeVisible();

        // Verify collection date (shown in Date column)
        await expect(page.getByText(DOVE_CSV_DATA.collectionStartDate).first()).toBeVisible();

        // A complete imported sample starts in curation.
        await expect(page.getByRole('cell', { name: 'Curation' }).first()).toBeVisible();
    });

    test('can upload DIVE CSV file and see data in /igsns table', async ({ page, diveCsv }) => {
        // Navigate to dashboard
        await page.goto('/dashboard');

        // Upload CSV
        const fileInput = page.getByTestId('unified-file-input');
        const csvFile = diveCsv.file;
        await fileInput.setInputFiles(csvFile);
        await openIgsnListAfterDashboardUpload(page);

        // Verify data (use exact match for IGSN column)
        await expect(page.getByRole('cell', { name: diveCsv.igsn, exact: true }).first()).toBeVisible({ timeout: 10000 });
        await expect(page.getByRole('cell', { name: DIVE_CSV_DATA.sampleType }).first()).toBeVisible();
        await expect(page.getByRole('cell', { name: DIVE_CSV_DATA.material }).first()).toBeVisible();
        await expect(page.getByText(DIVE_CSV_DATA.collectionStartDate).first()).toBeVisible();
    });

    test('can upload two Parent CSVs in the same Import Hub session', async ({ page, doveCsv, diveCsv }) => {
        await page.goto('/dashboard');
        const first = await uploadCsvThroughUi(page, doveCsv.file);
        expect(first.status()).toBe(202);
        expect(await first.json()).toMatchObject({ filename: doveCsv.file.name });
        await expect(page.getByTestId('dropzone-success-alert')).toContainText(doveCsv.file.name);
        await page.getByRole('button', { name: 'Upload another file' }).click();

        const second = await uploadCsvThroughUi(page, diveCsv.file);
        expect(second.status()).toBe(202);
        expect(await second.json()).toMatchObject({ filename: diveCsv.file.name });
        await expect(page.getByTestId('dropzone-success-alert')).toContainText(diveCsv.file.name);
        await openIgsnListAfterDashboardUpload(page);

        const doveRow = await findImportedSample(page, doveCsv, 2);
        const diveRow = await findImportedSample(page, diveCsv, 2);
        await expect(doveRow.getByRole('cell', { name: DOVE_CSV_DATA.material, exact: true })).toBeVisible();
        await expect(diveRow.getByRole('cell', { name: DIVE_CSV_DATA.material, exact: true })).toBeVisible();
    });

    test('uses the sample name as the title when an older Parent CSV omits the title column', async ({ page, doveCsv }) => {
        await page.goto('/dashboard');
        const response = await uploadCsvThroughUi(page, {
            name: 'legacy-parent.csv',
            mimeType: 'text/csv',
            buffer: Buffer.from(`igsn|name|sample_type\n${doveCsv.igsn}|${DOVE_CSV_DATA.name}|${DOVE_CSV_DATA.sampleType}\n`),
        });
        expect(response.status()).toBe(202);
        await openIgsnListAfterDashboardUpload(page);

        const row = await findImportedSample(page, doveCsv);
        await expect(row.getByRole('cell', { name: DOVE_CSV_DATA.name, exact: true })).toBeVisible();
    });

    test('repeats a Parent CSV upload with a new token after a single HTTP 419', async ({ page, doveCsv }) => {
        await page.goto('/dashboard');
        await page.route(`**${csvUploadPath}`, (route) => route.fulfill({ status: 419, contentType: 'text/html', body: '<h1>Page expired</h1>' }), {
            times: 1,
        });

        expect((await uploadCsvThroughUi(page, doveCsv.file)).status()).toBe(419);
        await expect(page.getByTestId('dropzone-success-alert')).toContainText(doveCsv.file.name);
    });

    test('can reload and select a Parent CSV again when a new token is rejected as well', async ({ page, doveCsv }) => {
        await page.goto('/dashboard');
        await page.route(`**${csvUploadPath}`, (route) => route.fulfill({ status: 419, contentType: 'text/html', body: '<h1>Page expired</h1>' }));

        expect((await uploadCsvThroughUi(page, doveCsv.file)).status()).toBe(419);
        await expect(page.getByTestId('dropzone-error-alert')).toContainText('Reload the page to refresh your session');
        await page.unroute(`**${csvUploadPath}`);
        const [dashboard] = await Promise.all([
            page.waitForResponse((response) => response.request().isNavigationRequest() && new URL(response.url()).pathname === '/dashboard'),
            page.getByRole('button', { name: 'Reload page', exact: true }).press('Enter'),
        ]);
        expect(dashboard.status()).toBe(200);

        expect((await uploadCsvThroughUi(page, doveCsv.file)).status()).toBe(202);
        await expect(page.getByTestId('dropzone-success-alert')).toContainText(doveCsv.file.name);
    });

    test('shows an unconfirmed import for an HTML gateway error and allows a manual retry', async ({ page, doveCsv }) => {
        await page.goto('/dashboard');
        await page.route(`**${csvUploadPath}`, (route) => route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' }), {
            times: 1,
        });

        expect((await uploadCsvThroughUi(page, doveCsv.file)).status()).toBe(502);
        const alert = page.getByTestId('dropzone-error-alert');
        await expect(alert).toContainText('Import status unknown');
        await expect(alert).toContainText('We could not confirm whether the file was queued.');
        const [retried] = await Promise.all([
            page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === csvUploadPath),
            page.getByRole('button', { name: 'Retry upload' }).click(),
        ]);
        expect(retried.status()).toBe(202);
        await expect(page.getByTestId('dropzone-success-alert')).toContainText(doveCsv.file.name);
    });

    test('recovers an accepted Parent CSV upload when the browser loses the receipt', async ({ page, doveCsv }) => {
        await page.goto('/dashboard');
        await page.evaluate((uploadPath) => {
            const originalFetch = window.fetch;
            window.fetch = async (...args) => {
                const response = await originalFetch.apply(window, args);
                if (response.status !== 202 || new URL(response.url, window.location.origin).pathname !== uploadPath) return response;

                const receipt = await response.json();
                sessionStorage.setItem('playwright-accepted-igsn-import', receipt.id);
                window.fetch = originalFetch;
                return new Response('Gateway error', { status: 502 });
            };
        }, csvUploadPath);

        expect((await uploadCsvThroughUi(page, doveCsv.file)).status()).toBe(202);
        await expect(page.getByTestId('dropzone-error-alert')).toContainText('Import status unknown');
        const acceptedId = await page.evaluate(() => sessionStorage.getItem('playwright-accepted-igsn-import'));
        expect(acceptedId).toBeTruthy();

        const [retry] = await Promise.all([
            page.waitForResponse((value) => value.request().method() === 'POST' && new URL(value.url()).pathname === csvUploadPath),
            page.getByRole('button', { name: 'Retry upload' }).click(),
        ]);
        expect(retry.status()).toBe(202);
        expect(await retry.json()).toMatchObject({ id: acceptedId });
        await openIgsnListAfterDashboardUpload(page);
        await findImportedSample(page, doveCsv);
    });

    test('restores a queued import after reloading the dashboard', async ({ page, doveCsv }) => {
        await page.goto('/dashboard');
        await page.route(
            '**/dashboard/igsn-csv-imports/*?page=1',
            async (route) => {
                const id = new URL(route.request().url()).pathname.split('/').at(-1);
                await route.fulfill({
                    json: {
                        id,
                        filename: doveCsv.file.name,
                        status: 'queued',
                        total: null,
                        processed: 0,
                        created: 0,
                        failed: 0,
                        message: null,
                        errors: [],
                        warnings: [],
                        page: 1,
                        last_page: 1,
                    },
                });
            },
            { times: 1 },
        );
        expect((await uploadCsvThroughUi(page, doveCsv.file)).status()).toBe(202);
        await expect(page.getByText('Waiting for an import worker')).toBeVisible();

        await page.reload();
        await openIgsnListAfterDashboardUpload(page);
        await findImportedSample(page, doveCsv);
    });

    test('shows general CSV descriptions without numbered columns and formats collection method details', async ({ page, sampleSuffix }) => {
        const igsn = 'HOLE' + sampleSuffix;
        const row = await prepareRegistrationSample(page, {
            igsn,
            suffix: sampleSuffix,
            file: {
                name: 'borehole.csv',
                mimeType: 'text/csv',
                buffer: Buffer.from(
                    'igsn|name|sample_type|material|givenName|familyName|geological_age|geological_unit|description|collection_method_descr\n' +
                        `${igsn}|B1|Hole|Rock|Jo|Fixture|N/A, Jurassic|N/A, n/a|Direction: NW; Inclination: 0;|` +
                        'Drilling Fluid Type: water; Bit Size: HQ2; Barrel Length [m]: 3; Core Recovery [%]: 101.61',
                ),
            },
        });
        const preview = await openReviewPreview(page, row);
        const value = (label: string) => preview.getByText(label, { exact: true }).locator('xpath=following-sibling::dd[1]');
        await expect(value('Project')).toHaveText('N/A');
        await expect(value('Geological Age')).toHaveText('Jurassic');
        await expect(value('Geological Unit')).toHaveText('N/A');
        await expect(value('Description')).toHaveJSProperty('innerText', 'Direction: NW\nInclination: 0');
        await expect(value('Collection Method Description')).toHaveJSProperty(
            'innerText',
            'Drilling Fluid Type: water\nBit Size: HQ2\nBarrel Length [m]: 3\nCore Recovery [%]: 101.61',
        );
        await preview.close();
    });

    test('shows core section lithology on the landing page and only the summary in the DataCite preview', async ({ page, sampleSuffix }) => {
        expect((await (await page.request.get('/api/datacite/prefixes')).json()).test_mode).toBe(true);
        const igsn = 'SECTION' + sampleSuffix;
        const row = await prepareRegistrationSample(page, {
            igsn,
            suffix: sampleSuffix,
            file: {
                name: 'sections.csv',
                mimeType: 'text/csv',
                buffer: Buffer.from(
                    'igsn|name|sample_type|material|givenName|familyName|description_1|description_2|description_3\n' +
                        `${igsn}|A1|Core Section|Rock|Jo|Fixture|Curated length: 1; Core catcher: 0;|Top Depth within Section [cm]: 0; Color: grey;|Top Depth within Section [cm]: 70; Color: white;`,
                ),
            },
        });

        await row.getByRole('button', { name: 'Register at DataCite' }).click();
        const dialog = page.getByRole('dialog', { name: 'IGSN registration preview' });
        const json = dialog.getByLabel('DataCite JSON request');
        await expect(json).toBeVisible();
        expect(JSON.parse(await json.innerText()).data.attributes.descriptions).toEqual([
            { description: 'Curated length: 1', descriptionType: 'Other', lang: 'en' },
            { description: 'Core catcher: 0', descriptionType: 'Other', lang: 'en' },
        ]);
        await dialog.getByRole('button', { name: 'Close preview', exact: true }).click();

        const preview = await openReviewPreview(page, row);
        const groups = preview.locator('[data-slot="igsn-description-group"]');
        await expect(groups).toHaveCount(3);
        await expect(groups.first().locator('dt')).toHaveText('Description');
        await expect(groups.first().locator('dd')).toHaveJSProperty('innerText', 'Curated length: 1\nCore catcher: 0');
        for (const [index, color] of ['grey', 'white'].entries()) {
            await expect(groups.nth(index + 1).getByText('Top Depth within Section [cm]', { exact: true })).toBeVisible();
            await expect(groups.nth(index + 1).getByText(color, { exact: true })).toBeVisible();
        }
        await preview.close();
    });

    test('previews a CSV sample with a draft page and preserves its workflow status', async ({ page, doveCsv }) => {
        expect((await (await page.request.get('/api/datacite/prefixes')).json()).test_mode).toBe(true);
        const row = await prepareRegistrationSample(page, doveCsv);
        await row.getByRole('button', { name: 'Register at DataCite' }).click();
        const dialog = page.getByRole('dialog', { name: 'IGSN registration preview' });
        const json = dialog.getByLabel('DataCite JSON request');
        await expect(json).toBeVisible();
        expect(JSON.parse(await json.innerText()).data.attributes).toMatchObject({
            doi: `10.60510/${doveCsv.igsn.toLowerCase()}`,
            types: { resourceTypeGeneral: 'PhysicalObject' },
            publicationYear: expect.stringMatching(/^\d{4}$/),
            contributors: expect.arrayContaining([expect.objectContaining({ contributorType: 'ProjectLeader' })]),
            relatedIdentifiers: expect.arrayContaining([expect.objectContaining({ relationType: 'IsCitedBy' })]),
            geoLocations: expect.arrayContaining([
                expect.objectContaining({
                    geoLocationPoint: { pointLongitude: expect.any(Number), pointLatitude: expect.any(Number) },
                }),
            ]),
            event: 'publish',
        });
        const downloaded = page.waitForEvent('download');
        await dialog.getByRole('button', { name: 'Download IGSN Core XML preview' }).click();
        expect((await downloaded).suggestedFilename()).toBe('igsn-core-preview.xml');
        await dialog.getByRole('button', { name: 'Close preview', exact: true }).click();
        await expect(row.getByText('Curation', { exact: true })).toBeVisible();
        await page.reload();
        await expect(row.getByText('Curation', { exact: true })).toBeVisible();
    });

    test('opens the verified DOI in a new tab for Published', async ({ context, page, doveCsv }) => {
        await page.goto('/dashboard');
        await uploadCsvThroughUi(page, doveCsv.file);
        await openIgsnListAfterDashboardUpload(page);
        const doi = '10.60510/' + doveCsv.igsn.toLowerCase();
        // The browser stack uses simulated registrations. Supply the verified list response at the HTTP boundary.
        await page.route(
            (url) => url.pathname === '/igsns' && url.searchParams.has('search'),
            async (route) => {
                const response = await route.fetch();
                if (!route.request().headers()['x-inertia']) return route.fulfill({ response });
                const payload = await response.json();
                for (const sample of payload.props.igsns ?? []) {
                    if (sample.igsn === doveCsv.igsn) Object.assign(sample, { publicstatus: 'published', published_doi: doi });
                }
                await route.fulfill({ response, json: payload });
            },
        );
        const row = await findImportedSample(page, doveCsv);
        await context.route('https://doi.org/' + doi, (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Sample landing page</h1>' }));
        const popup = context.waitForEvent('page');
        await row.getByRole('button', { name: /Published - Click to open DOI/i }).click();
        const tab = await popup;
        await expect(tab).toHaveURL('https://doi.org/' + doi);
        await expect(tab.getByRole('heading', { name: 'Sample landing page' })).toBeVisible();
        await tab.close();
    });

    test('starts review on a saved preview, opens the status link and confirms a review invitation', async ({ page, doveCsv }) => {
        const row = await prepareRegistrationSample(page, doveCsv);
        const preview = await openReviewPreview(page, row);
        await expect(preview).toHaveURL(/[?&]preview=/);
        await preview.close();
        await row.getByRole('checkbox').check();
        await page.getByRole('button', { name: 'Send review link', exact: true }).click();
        const confirmation = page.getByRole('alertdialog');
        await expect(confirmation).toContainText('ContactPerson');
        const result = page.waitForResponse(
            (response) => response.url().endsWith('/resources/send-review-links') && response.request().method() === 'POST',
        );
        await confirmation.getByRole('button', { name: 'Send review links', exact: true }).click();
        expect([200, 207]).toContain((await result).status());
    });

    test('asks before adding a sample family and keeps the selected child on cancel', async ({ page, sampleSuffix }, info) => {
        await page.goto('/dashboard');
        test.setTimeout(150_000);
        const root = `BORE-${sampleSuffix}`;
        const parent = `CORE-${sampleSuffix}`;
        const child = `LEAF-${sampleSuffix}`;
        await page.getByTestId('unified-file-input').setInputFiles({
            name: 'registration-family.csv',
            mimeType: 'text/csv',
            buffer: Buffer.from(
                [
                    'igsn|name|title|parent_igsn|material|collector',
                    `${root}|BORE-1|Borehole||Rock|Fixture, Jo`,
                    `${parent}|CORE-1|Core section|${root}|Rock|Fixture, Jo`,
                    `${child}|SAMPLE-1|Individual sample|${parent}|Rock|Fixture, Jo`,
                ].join('\n'),
            ),
        });
        await openIgsnListAfterDashboardUpload(page);
        await page.goto(`/igsns?view=list&search=${sampleSuffix}`);
        const row = (identifier: string) => page.getByRole('row').filter({ has: page.getByRole('cell', { name: identifier, exact: true }) });
        await createRegistrationLandingPage(page, row(child));

        const selection = row(child).getByRole('checkbox');
        await selection.check();
        await page.getByRole('button', { name: 'Register Selected' }).click();
        const blocked = page.getByRole('alertdialog', { name: 'IGSN registration blocked' });
        await expect(blocked).toContainText(parent.toLowerCase());
        await expect(blocked).toContainText('landing page');
        await blocked.getByRole('button', { name: 'Close' }).click();
        await expect(selection).toBeChecked();

        await createRegistrationLandingPage(page, row(root));
        await createRegistrationLandingPage(page, row(parent));
        await selection.check();
        await page.getByRole('button', { name: 'Register Selected' }).click();
        const approval = page.getByRole('alertdialog', { name: 'Register required parent IGSNs' });
        await expect(approval.getByRole('listitem').nth(0)).toContainText(root.toLowerCase());
        await expect(approval.getByRole('listitem').nth(1)).toContainText(parent.toLowerCase());
        await approval.getByRole('button', { name: 'Cancel' }).click();
        await expect(selection).toBeChecked();
        await expect(row(child).getByText('Curation', { exact: true })).toBeVisible();

        await row(child).getByRole('button', { name: 'Register at DataCite' }).click();
        const started = page.waitForResponse(
            (response) => response.request().method() === 'POST' && /^\/igsns\/\d+\/register$/.test(new URL(response.url()).pathname),
        );
        await approval.getByRole('button', { name: 'Preview with parents' }).click();
        const run = await started;
        if (run.status() === 422 && !info.config.configFile?.endsWith('playwright.docker.config.ts')) {
            expect((await run.json()).errors.queue).toContain('A persistent queue connection is required for IGSN batch registration.');
            return;
        }
        expect(run.status()).toBe(202);
        expect((await run.json()).run.total).toBe(3);
        const preview = page.getByRole('dialog', { name: 'IGSN registration preview' });
        await expect(preview.getByRole('combobox', { name: 'IGSN' })).toBeVisible({ timeout: 60_000 });
        await preview.getByRole('button', { name: 'Close preview', exact: true }).click();
        for (const identifier of [root, parent, child]) {
            await expect(row(identifier).getByText('Curation', { exact: true })).toBeVisible();
        }
    });

    for (const publish of [false, true]) {
        test(`bulk landing page setup ${publish ? 'publishes confirmed pages' : 'creates drafts'} and preserves selected children`, async ({
            page,
            request,
            sampleSuffix,
        }, info) => {
            await page.goto('/dashboard');
            test.setTimeout(150_000);
            const parent = `BORE-${sampleSuffix}`;
            const existing = `CORE-A-${sampleSuffix}`;
            const missing = `CORE-B-${sampleSuffix}`;
            await page.getByTestId('unified-file-input').setInputFiles({
                name: 'landing-page-setup-family.csv',
                mimeType: 'text/csv',
                buffer: Buffer.from(
                    [
                        'igsn|name|title|parent_igsn|material|collector',
                        `${parent}|BORE|Borehole||Rock|Fixture, Jo`,
                        `${existing}|CORE-A|First core|${parent}|Rock|Fixture, Jo`,
                        `${missing}|CORE-B|Second core|${parent}|Rock|Fixture, Jo`,
                    ].join('\n'),
                ),
            });
            await openIgsnListAfterDashboardUpload(page);
            const row = (identifier: string) =>
                page.getByRole('row').filter({ has: page.getByRole('checkbox', { name: `Select ${identifier}`, exact: true }) });
            await page.goto(`/igsns?view=list&search=${sampleSuffix}`);
            await createRegistrationLandingPage(page, row(existing));
            await openIgsnHierarchy(page);
            const [children] = await Promise.all([
                page.waitForResponse(
                    (response) => response.request().method() === 'GET' && /^\/igsns\/\d+\/children$/.test(new URL(response.url()).pathname),
                ),
                row(parent)
                    .getByRole('button', { name: `Expand children of ${parent}` })
                    .click(),
            ]);
            expect(children.ok()).toBe(true);
            const family = (await children.json()) as { igsns: { igsn: string }[] };
            expect(family.igsns.map((sample) => sample.igsn).sort()).toEqual([existing, missing].sort());
            await row(existing).getByRole('checkbox').check();
            await row(missing).getByRole('checkbox').check();
            const check = page.waitForRequest((req) => req.url().endsWith('/igsns/landing-page-setup/preview'));
            await page.getByRole('button', { name: 'Set up landing pages' }).click();
            const { ids } = (await check).postDataJSON() as { ids: number[] };
            const dialog = page.getByRole('dialog');
            await expect(dialog).toContainText('2 selected · 1 to create · 1 already set up');
            if (publish) {
                await dialog.getByRole('switch', { name: 'Publish in ERNIE' }).click();
                await dialog.getByRole('button', { name: 'Review publication' }).click();
                await expect(dialog).toContainText('publicly accessible in ERNIE');
            }
            const [accepted] = await Promise.all([
                page.waitForResponse((response) => response.url().endsWith('/igsns/landing-page-setup/runs')),
                dialog.getByRole('button', { name: publish ? 'Create and publish 1 landing page' : 'Create 1 draft' }).click(),
            ]);
            if (accepted.status() === 422 && !info.config.configFile?.endsWith('playwright.docker.config.ts')) {
                await expect(dialog.getByRole('alert')).toContainText('A persistent queue connection is required');
                await dialog.getByRole('button', { name: 'Cancel' }).click();
                await expect(row(missing).getByRole('checkbox')).toBeChecked();
                return;
            }
            expect(accepted.status()).toBe(202);
            await expect(dialog).toContainText('1 created · 1 skipped · 0 failed · 0 pending', { timeout: 60_000 });
            await dialog.getByRole('button', { name: 'Close', exact: true }).click();
            for (const name of [missing, existing]) {
                await expect(row(name).getByRole('checkbox')).toBeChecked();
                await expect(row(name).getByRole('button', { name: 'Register at DataCite' })).toBeEnabled();
            }
            await expect(row(parent).getByRole('button', { name: 'Register at DataCite' })).toBeDisabled();
            for (const [index, id] of ids.entries()) {
                const config = await page.request.get(`/resources/${id}/landing-page`);
                expect(config.ok()).toBe(true);
                const { landing_page: landingPage } = await config.json();
                const isPublic = publish && index === 1;
                expect(landingPage.status).toBe(isPublic ? 'published' : 'draft');
                const publicPage = await request.get(new URL(landingPage.public_url).pathname);
                expect(publicPage.status()).toBe(isPublic ? 200 : 404);
            }
            await page.getByRole('button', { name: 'View setup progress' }).click();
            await expect(dialog).toContainText('Setup finished');
            await dialog.getByRole('button', { name: 'Close', exact: true }).click();
            const registration = page.waitForRequest((req) => req.url().endsWith('/igsns/registration-plan'));
            await page.getByRole('button', { name: 'Register Selected' }).click();
            expect((await registration).postDataJSON().ids).toEqual(ids);
        });
    }

    test('confirms both checkbox-selected samples with the persistent Docker worker', async ({ page, doveCsv, diveCsv }, info) => {
        test.setTimeout(150_000);
        expect((await (await page.request.get('/api/datacite/prefixes')).json()).test_mode).toBe(true);
        const first = await prepareRegistrationSample(page, doveCsv);
        const second = await prepareRegistrationSample(page, diveCsv, 2);
        await first.getByRole('checkbox').check();
        await second.getByRole('checkbox').check();
        const started = page.waitForResponse(
            (response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/igsns/batch-register',
        );
        await page.getByRole('button', { name: /Register Selected/i }).click();
        const response = await started;
        if (response.status() === 422 && !info.config.configFile?.endsWith('playwright.docker.config.ts')) {
            // The synchronous browser profiles exercise the queue-configuration error through the same UI.
            const message = 'A persistent queue connection is required for IGSN batch registration.';
            expect((await response.json()).errors.queue).toContain(message);
            await expect(page.getByText(message, { exact: true })).toBeVisible();
            await expect(first.getByText('Curation', { exact: true })).toBeVisible();
            await expect(second.getByText('Curation', { exact: true })).toBeVisible();
            return;
        }
        expect(response.status()).toBe(202);
        const dialog = page.getByRole('dialog', { name: 'IGSN registration preview' });
        const samples = dialog.getByRole('combobox', { name: 'IGSN' });
        await expect(samples).toBeVisible({ timeout: 60_000 });
        await samples.press('Enter');
        const listbox = page.getByRole('listbox');
        await expect(listbox.getByRole('option')).toHaveCount(2);
        await page.keyboard.press('Escape');
        await expect(samples).toBeFocused();
        for (const sample of [doveCsv, diveCsv]) {
            await samples.click();
            await listbox.getByRole('option', { name: sample.igsn, exact: true }).click();
            await expect(samples).toHaveText(sample.igsn);
            await expect(dialog.getByLabel('DataCite JSON request')).toContainText(sample.igsn.toLowerCase());
        }
        await dialog.getByRole('button', { name: 'Close preview', exact: true }).click();
        await expect(first.getByText('Curation', { exact: true })).toBeVisible();
        await expect(second.getByText('Curation', { exact: true })).toBeVisible();
    });

    test('rejects duplicate IGSN upload with clear error message', async ({ page, doveCsv }) => {
        await page.goto('/dashboard');
        expect((await uploadCsvThroughUi(page, doveCsv.file)).status()).toBe(202);
        await page.getByRole('button', { name: 'Upload another file' }).click();
        expect((await uploadCsvThroughUi(page, doveCsv.file)).status()).toBe(202);

        // Wait for error state - duplicate IGSNs are now validated before storage
        await expect(page.getByTestId('dropzone-error-state')).toBeVisible({ timeout: 15000 });
        await expect(page.getByTestId('dropzone-error-alert')).toBeVisible();

        // Verify the error message mentions the duplicate IGSN
        const duplicateError = page.getByTestId('dropzone-error-state').getByRole('listitem');
        await expect(duplicateError).toBeVisible();
        await expect(duplicateError).toContainText(/already exists/i);
        await expect(duplicateError).toContainText(doveCsv.igsn);
    });

    test('admin can delete IGSN from /igsns page', async ({ page, doveCsv }) => {
        // First ensure an IGSN exists
        await page.goto('/dashboard');
        const fileInput = page.getByTestId('unified-file-input');
        await fileInput.setInputFiles(doveCsv.file);

        await openIgsnListAfterDashboardUpload(page);

        const row = await findImportedSample(page, doveCsv);
        const checkbox = row.getByRole('checkbox');
        await checkbox.check();
        await expect(checkbox).toBeChecked();

        // Click the bulk delete button in the toolbar
        const deleteButton = page.getByRole('button', { name: /delete/i });
        await expect(deleteButton).toBeVisible({ timeout: 5000 });
        await deleteButton.click();

        // Confirm deletion in dialog
        const confirmButton = page.getByRole('alertdialog').getByRole('button', { name: /delete/i });
        const deletion = page.waitForResponse(
            (response) => response.request().method() === 'DELETE' && new URL(response.url()).pathname === '/igsns/batch',
            { timeout: 15000 },
        );
        const refreshedList = page.waitForResponse(
            (response) => response.request().method() === 'GET' && new URL(response.url()).pathname === '/igsns',
            { timeout: 15000 },
        );
        await confirmButton.click();
        expect([302, 303]).toContain((await deletion).status());
        const listResponse = await refreshedList;
        expect(listResponse.ok()).toBeTruthy();
        await listResponse.finished();

        // Wait for the row to be removed
        await expect(row).not.toBeVisible({ timeout: 10000 });
    });

    test('hides DataCite downloads for a newly imported sample', async ({ page, doveCsv }) => {
        await page.goto('/dashboard');
        await page.getByTestId('unified-file-input').setInputFiles(doveCsv.file);
        await openIgsnListAfterDashboardUpload(page);
        const row = await findImportedSample(page, doveCsv);
        await expect(row.getByRole('button', { name: 'Export as DataCite JSON' })).toHaveCount(0);
        await expect(row.getByRole('button', { name: 'Export as JSON-LD' })).toHaveCount(0);
        await expect(row.getByRole('button', { name: 'Setup Landing Page' })).toBeVisible();
    });

    test('downloads schema-valid DataCite JSON and JSON-LD for a registered sample', async ({ page }) => {
        const doi = '10.60510/gfbno7002exz3001';
        await page.goto(`/igsns?view=list&search=${encodeURIComponent(doi)}`);
        await expect(page.getByRole('combobox', { name: 'DataCite profile' })).toHaveCount(0);
        const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: doi, exact: true }) });
        await expect(row.getByRole('button', { name: 'Update Metadata at DataCite' })).toBeVisible();

        const { exportResponse, jsonData } = await exportIgsnMetadataThroughUi(
            page,
            row.getByRole('button', { name: 'Export as DataCite JSON' }),
            'json',
        );
        expect(exportResponse.headers()['content-disposition']).toContain(`igsn-${doi.replace('/', '-')}.json`);
        expect(jsonData.data.type).toBe('dois');
        expect(jsonData.data.attributes).toMatchObject({
            doi,
            titles: expect.any(Array),
            creators: expect.any(Array),
            publisher: expect.anything(),
            publicationYear: expect.stringMatching(/^\d{4}$/),
            types: { resourceTypeGeneral: 'PhysicalObject' },
        });
        await expect(page.getByRole('dialog', { name: 'JSON Export Failed' })).toHaveCount(0);

        const linkedData = await exportIgsnMetadataThroughUi(page, row.getByRole('button', { name: 'Export as JSON-LD' }), 'jsonld');
        expect(linkedData.exportResponse.headers()['content-disposition']).toContain(`igsn-${doi.replace('/', '-')}.jsonld`);
        expect(linkedData.exportResponse.headers()['content-type']).toContain('application/ld+json');
        expect(linkedData.jsonData).toMatchObject({
            '@id': `https://doi.org/${doi}`,
            publicationYear: { value: jsonData.data.attributes.publicationYear },
            resourceType: { attrs: { resourceTypeGeneral: 'PhysicalObject' } },
        });
        await expect(page.getByRole('dialog', { name: 'JSON-LD Export Failed' })).toHaveCount(0);
    });
});

samples('resumes a Parent CSV upload after signing back in', async ({ context, page, doveCsv }) => {
    await page.goto('/login');
    await page.getByLabel('Email address').fill(TEST_USER_EMAIL);
    await page.getByLabel('Password').fill(TEST_USER_PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 15000 });
    const logoutTab = await context.newPage();
    await logoutTab.goto('/dashboard');
    await logoutTab.getByRole('button', { name: /Test User/ }).click();
    const [logoutResponse] = await Promise.all([
        logoutTab.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/logout'),
        logoutTab.getByRole('menuitem', { name: 'Log out' }).click(),
    ]);
    expect([302, 303]).toContain(logoutResponse.status());
    await logoutResponse.finished();
    // A protected request in another tab can set a different intended destination.
    await logoutTab.goto('/docs');
    await expect(logoutTab).toHaveURL('/login');
    await logoutTab.close();

    const response = await uploadCsvThroughUi(page, doveCsv.file);
    expect(response.status()).toBe(401);
    expect(response.headers()['content-type']).toContain('application/json');
    await expect(page.getByTestId('dropzone-error-alert')).toContainText('Your session has expired.');

    await page.getByRole('link', { name: 'Log in again' }).click();
    const loginPage = new LoginPage(page);
    await loginPage.verifyOnLoginPage();
    await loginPage.loginAndWaitForDashboard(TEST_USER_EMAIL, TEST_USER_PASSWORD);

    expect((await uploadCsvThroughUi(page, doveCsv.file)).status()).toBe(202);
    await openIgsnListAfterDashboardUpload(page);
    await findImportedSample(page, doveCsv);
});

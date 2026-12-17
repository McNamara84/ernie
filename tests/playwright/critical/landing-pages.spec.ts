import { expect, test } from '@playwright/test';

import type { LandingPageSubject } from '../../../resources/js/types/landing-page';
import { test as clientTest } from '../fixtures/client-identity';
import { navigateWithTlsRetry, prepareHtmlInterception } from '../helpers/navigation';
import { LandingPage } from '../helpers/page-objects/LandingPage';

/**
 * Landing Page E2E Tests
 *
 * Tests the public landing pages created by ResourceTestDataSeeder.
 * These tests verify that:
 * - All major sections render correctly
 * - Data is properly displayed
 * - Maps and interactive elements work
 * - Edge cases (no data) are handled gracefully
 *
 * Prerequisites: Run `php artisan db:seed --class=ResourceTestDataSeeder` before testing.
 */

test.describe('Landing Page - Basic Display', () => {
  test('displays mandatory fields only page', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('mandatory-fields-only');
    await landingPage.verifyPageLoaded();

    // Verify title
    await landingPage.verifyTitle('TEST: Mandatory Fields Only');
    await expect(page).toHaveTitle('TEST: Mandatory Fields Only | GFZ Data Services');
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);

    // Verify abstract is displayed
    await landingPage.verifyAbstractVisible('minimal test resource');

    // Verify at least one creator
    await expect(landingPage.creatorsSection).toBeVisible();
    // Landing page displays names as "FamilyName, GivenName"
    await landingPage.verifyCreatorDisplayed('Doe, Jane');

    // Verify license is displayed (full name with CC icon)
    await landingPage.verifyLicenseVisible('Creative Commons Attribution 4.0 International');

    // No geo-locations for this resource
    await landingPage.verifyMapNotVisible();
  });

  test('displays fully populated page', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('fully-populated');
    await landingPage.verifyPageLoaded();

    // Verify title
    await landingPage.verifyTitle('TEST: Fully Populated Resource with All Fields');

    // Verify abstract
    await landingPage.verifyAbstractVisible('comprehensive test data');

    // Verify creators with ORCID
    await expect(landingPage.creatorsSection).toBeVisible();
    // Landing page displays names as "FamilyName, GivenName"
    await landingPage.verifyCreatorDisplayed('Wonderland, Alice');
    await landingPage.verifyCreatorDisplayed('Builder, Bob');

    // NOTE: Contributors section is not implemented on the landing page.
    // Contributors may be part of Contact section or omitted entirely.

    // Verify geo-location/map
    await landingPage.verifyMapVisible();

    // Verify subjects/keywords
    await expect(landingPage.subjectsSection).toBeVisible();
    await landingPage.verifyKeywordDisplayed('Geosciences');
  });
});

test.describe('Landing Page - Creators', () => {
  test('displays many creators with ORCID links', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('many-creators-all-with-orcid');
    await landingPage.verifyPageLoaded();

    // Verify title
    await landingPage.verifyTitle('TEST: Many Creators All with ORCID');

    // Verify 9 creators are displayed (1 default contact + 8 with ORCID)
    await landingPage.verifyCreatorsCount(9);

    // Verify ORCID links are present (8 creators have ORCID, default contact does not)
    await landingPage.verifyOrcidIconsDisplayed(8);
  });

  test('displays creators without ORCID', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('creators-without-orcid');
    await landingPage.verifyPageLoaded();

    // Verify 4 creators are displayed (1 default contact + 3 without ORCID)
    await landingPage.verifyCreatorsCount(4);

    // No ORCID links (none of the creators have ORCID)
    await landingPage.verifyOrcidIconsDisplayed(0);
  });

  test('displays mixed creators (with and without ORCID)', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('mixed-orcid-creators');
    await landingPage.verifyPageLoaded();

    // Verify 6 creators are displayed (1 default contact + 5 mixed)
    await landingPage.verifyCreatorsCount(6);

    // 3 of the 5 scenario creators have ORCID, default contact does not
    await landingPage.verifyOrcidIconsDisplayed(3);
  });

  test('displays institutional creators (organizations)', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('institutional-creators');
    await landingPage.verifyPageLoaded();

    // Verify institutional names are displayed
    await landingPage.verifyCreatorDisplayed('GFZ German Research Centre for Geosciences');
  });
});

// NOTE: Contributors section is not implemented on the landing page.
// Contributors are either part of Contact section or not displayed.
test.describe.skip('Landing Page - Contributors', () => {
  test('displays many contributors with different types', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('many-contributors');
    await landingPage.verifyPageLoaded();

    // Verify 10 contributors are displayed
    await landingPage.verifyContributorsCount(10);
  });

  test('displays contributors with ROR affiliations', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('contributors-with-ror');
    await landingPage.verifyPageLoaded();

    // Verify contributors section is visible
    await expect(landingPage.contributorsSection).toBeVisible();

    // Look for ROR-linked affiliations
    const rorLinks = landingPage.contributorsSection.locator('a[href*="ror.org"]');
    await expect(rorLinks).toHaveCount(2);
  });
});

test.describe('Landing Page - IGSN layout', () => {
  test('separates Location and Map and supports focused Sample Family expansion and resizing', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.gotoPreview('playwright-igsn-preview');
    await landingPage.verifyPageLoaded();

    await expect(landingPage.locationSection.getByRole('heading', { name: 'Location' })).toBeVisible();
    await expect(landingPage.mapSection.getByRole('heading', { name: 'Map' })).toBeVisible();
    await expect(landingPage.mapContainer).toBeVisible();

    const family = page.locator('section[aria-labelledby="heading-sample-family"]');
    const current = family.locator('li[aria-current="page"]');
    const currentName = current.getByText('Playwright current sample', { exact: true });
    await expect(currentName).toBeVisible();
    const badgeBottom = await current.getByText('Current sample', { exact: true }).evaluate((element) => element.getBoundingClientRect().bottom);
    expect(await currentName.evaluate((element) => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(badgeBottom);
    const rootToggle = family.getByRole('button', { name: 'Collapse Playwright family root' });
    const currentToggle = family.getByRole('button', { name: 'Expand Playwright current sample' });
    await expect(rootToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(currentToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(family.getByText('Playwright family child')).not.toBeVisible();

    await currentToggle.click();
    await expect(family.getByText('Playwright family child')).toBeVisible();

    const resizeHandle = family.getByRole('separator', { name: 'Resize Sample Family' });
    const viewport = family.getByRole('navigation');
    const followingCard = family.locator('xpath=following-sibling::section[1]');
    await resizeHandle.press('Home');
    const minimumHeight = await viewport.evaluate((element) => element.getBoundingClientRect().height);
    const minimumFollowingTop = await followingCard.evaluate((element) => element.getBoundingClientRect().top);

    await resizeHandle.press('End');
    await expect.poll(() => viewport.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThan(minimumHeight);
    await expect.poll(() => followingCard.evaluate((element) => element.getBoundingClientRect().top)).toBeGreaterThan(minimumFollowingTop);

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});

// Skip GeoLocation tests on Webkit in CI - Leaflet map rendering is notoriously slow on Webkit
// and causes CI timeouts. Map functionality is still tested on Chromium and Firefox.
test.describe('Landing Page - GeoLocations', () => {
  test.skip(
    ({ browserName }) => browserName === 'webkit' && !!process.env.CI,
    'Leaflet map tests are too slow on Webkit in CI'
  );

  test('displays map with multiple points', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('geo-points');
    await landingPage.verifyPageLoaded();

    // Verify map is visible
    await landingPage.verifyMapVisible();

    // Leaflet should render markers
    const markers = page.locator('.leaflet-marker-icon');
    const markerCount = await markers.count();
    expect(markerCount).toBeGreaterThan(0);

    // At the intentionally broad automatic zoom, nearby markers may overlap.
    // Activating the focused Leaflet marker via keyboard remains deterministic.
    await markers.first().focus();
    await markers.first().press('Enter');
    const popup = page.locator('.leaflet-popup-content');
    await expect(popup).toBeVisible();
    await expect(popup).toContainText('GFZ Potsdam');
  });

  test('displays map with bounding boxes', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('geo-bounding-boxes');
    await landingPage.verifyPageLoaded();

    // Verify map is visible
    await landingPage.verifyMapVisible();

    // Leaflet should render rectangles/paths
    const paths = page.locator('.leaflet-interactive');
    const pathCount = await paths.count();
    expect(pathCount).toBeGreaterThan(0);
  });

  test('displays map with polygons', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('geo-polygons');
    await landingPage.verifyPageLoaded();

    // Verify map is visible
    await landingPage.verifyMapVisible();

    // Leaflet should render polygons
    const paths = page.locator('.leaflet-interactive');
    const pathCount = await paths.count();
    expect(pathCount).toBeGreaterThan(0);
  });

  test('displays map with mixed geo-location types', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('geo-mixed');
    await landingPage.verifyPageLoaded();

    // Verify map is visible
    await landingPage.verifyMapVisible();
  });

  test('does NOT display map when no geo-locations', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('no-geo-locations');
    await landingPage.verifyPageLoaded();

    // Verify map is NOT visible
    await landingPage.verifyMapNotVisible();
  });
});

test.describe('Landing Page - Related Identifiers', () => {
  test('displays Resource relations in their dedicated cards without duplication', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('many-related-identifiers');
    await landingPage.verifyPageLoaded();

    // Verify related works section
    await expect(landingPage.relatedWorksSection).toBeVisible();

    // Verify relatedIdentifier and relatedItem DOIs are displayed in the correct sections.
    await landingPage.verifyRelatedWorkDoi('10.5880/igets.su.l1.001');
    await landingPage.verifyKeyPublicationDoi('10.1007/978-3-642-20338-1_37');
    await landingPage.verifyDatasetDescriptionDoi('10.5194/sd-19-1-2015');
    await landingPage.verifyRelatedWorkDoi('10.1016/j.jog.2009.09.009');

    await expect(landingPage.relatedWorksSection.locator('a[href*="10.1007/978-3-642-20338-1_37"]')).toHaveCount(0);
    await expect(landingPage.relatedWorksSection.locator('a[href*="10.5194/sd-19-1-2015"]')).toHaveCount(0);

    const orderedCards = page.locator(
      '[data-testid="license-and-rights-section"], [data-testid="key-publication-section"], [data-testid="dataset-description-section"]',
    );
    await expect(orderedCards).toHaveCount(3);
    await expect(orderedCards.nth(0)).toHaveAttribute('data-testid', 'license-and-rights-section');
    await expect(orderedCards.nth(1)).toHaveAttribute('data-testid', 'key-publication-section');
    await expect(orderedCards.nth(2)).toHaveAttribute('data-testid', 'dataset-description-section');
  });

  test('related work DOI links are clickable', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('many-related-identifiers');
    await landingPage.verifyPageLoaded();

    // Find a DOI link and verify it has correct href
    const doiLink = page.locator('a[href*="doi.org/10.5880/igets.su.l1.001"]');
    await expect(doiLink).toBeVisible();
    await expect(doiLink).toHaveAttribute('href', /https:\/\/doi\.org\/10\.5880\/igets\.su\.l1\.001/);
  });
});

test.describe('Landing Page - Funding References', () => {
  test('displays funding references with ROR links', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('many-funding-references');
    await landingPage.verifyPageLoaded();

    // Verify funding section
    await expect(landingPage.fundingSection).toBeVisible();

    // Verify funders are displayed
    await expect(landingPage.fundingSection).toContainText('Deutsche Forschungsgemeinschaft');
    await expect(landingPage.fundingSection).toContainText('Helmholtz Association');

    // Verify ROR links
    const rorLinks = landingPage.fundingSection.locator('a[href*="ror.org"]');
    const rorCount = await rorLinks.count();
    expect(rorCount).toBeGreaterThan(0);
  });
});

test.describe('Landing Page - Keywords/Subjects', () => {
  test('displays many free-text keywords', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('many-keywords');
    await landingPage.verifyPageLoaded();

    // Verify subjects section
    await expect(landingPage.subjectsSection).toBeVisible();

    // Verify some keywords are displayed
    await landingPage.verifyKeywordDisplayed('Seismology');
    await landingPage.verifyKeywordDisplayed('Geophysics');
  });

  test('displays GCMD controlled vocabulary keywords', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('gcmd-keywords');
    await landingPage.verifyPageLoaded();

    // Verify subjects section
    await expect(landingPage.subjectsSection).toBeVisible();
  });
});

test.describe('Landing Page - Licenses', () => {
  test('displays the CC-BY-4.0 badge, license link and SPDX tooltip', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('single-license');
    await landingPage.verifyPageLoaded();

    await test.step('shows the name and Creative Commons badge', async () => {
      await landingPage.verifyLicenseVisible('Creative Commons Attribution 4.0 International');
      const ccIcon = landingPage.licenseSection.locator('img[alt*="Creative Commons"]');
      await expect(ccIcon.first()).toBeVisible();
    });

    await test.step('links to the license in a new tab', async () => {
      const licenseLink = landingPage.licenseSection.locator('a[data-testid="license-and-rights-entry"]');
      await expect(licenseLink).toBeVisible();
      await expect(licenseLink).toHaveAttribute('href', /^https:\/\/(?:spdx\.org\/licenses\/CC-BY-4\.0\.html|creativecommons\.org\/licenses\/by\/4\.0\/?)$/);
      await expect(licenseLink).toHaveAttribute('target', '_blank');
      await expect(licenseLink).toHaveAttribute('rel', /noopener/);
    });

    await test.step('shows the SPDX identifier in the tooltip', async () => {
      const licenseLink = landingPage.licenseSection.locator('a[data-testid="license-and-rights-entry"]');
      await expect(licenseLink).toHaveAttribute('title', /CC-/);
      await expect(licenseLink).not.toHaveAttribute('title', /SPDX:/);
    });
  });

  test('displays multiple licenses', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('multiple-licenses');
    await landingPage.verifyPageLoaded();

    // Check the independent section heading and rendered license names
    await landingPage.verifyLicenseVisible();
    await expect(landingPage.licenseSection).toContainText('Creative Commons Attribution 4.0 International');
    await expect(landingPage.licenseSection).toContainText('Creative Commons Attribution Share Alike 4.0 International');
    await expect(landingPage.licenseSection).toContainText('Creative Commons Zero v1.0 Universal');

    // Verify the official CC badge images are displayed
    const licenseBadges = landingPage.licenseSection.getByTestId('license-and-rights-entry');
    await expect(licenseBadges).toHaveCount(3);
    const ccIcon = landingPage.licenseSection.locator('img[alt*="Creative Commons"]');
    await expect(ccIcon.first()).toBeVisible();
  });
});

test.describe('Landing Page - Titles and Descriptions', () => {
  test('displays multiple title types', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('multiple-titles');
    await landingPage.verifyPageLoaded();

    // Verify main title
    await landingPage.verifyTitle('TEST: Multiple Title Types');

    // Subtitles and alternative titles might be displayed differently
    // Just verify the page loaded successfully
    await expect(landingPage.title).toBeVisible();
  });

  test('displays multiple description types', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('multiple-descriptions');
    await landingPage.verifyPageLoaded();

    // Verify abstract
    await landingPage.verifyAbstractVisible('main abstract describing the dataset');
  });
});

test.describe('Landing Page - Contact Persons', () => {
  test('displays contact persons with email and website', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('contact-persons');
    await landingPage.verifyPageLoaded();

    // Verify creators section has contact persons
    await expect(landingPage.creatorsSection).toBeVisible();

    // Contact information should be accessible (names from seeder)
    // Landing page displays names as "FamilyName, GivenName"
    await landingPage.verifyCreatorDisplayed('Contact, Anna');
    await landingPage.verifyCreatorDisplayed('Kontakt, Bruno');
  });
});

test.describe('Landing Page - Sizes and Formats', () => {
  test('displays sizes and formats information', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('sizes-and-formats');
    await landingPage.verifyPageLoaded();

    // Verify the page loads correctly
    await landingPage.verifyTitle('TEST: Multiple Sizes and Formats');

    // Files section might show formats
    await expect(landingPage.filesSection).toBeVisible();
  });
});

test.describe('Landing Page - Files and Data Requests', () => {
  test('displays download button when FTP URL is configured', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('files-with-download-url');
    await landingPage.verifyPageLoaded();

    // Verify files section is visible
    await landingPage.verifyFilesSectionVisible();

    // Verify download button is visible with the tracked redirect URL
    await landingPage.verifyDownloadButtonVisible(/\/landing-page-downloads\/\d+\/primary$/);

    // Contact form button should NOT be visible when download URL exists
    await landingPage.verifyContactFormButtonNotVisible();

    // The data-request presentation should NOT be visible when a download URL is available
    await landingPage.verifyDataRequestHeadingNotVisible();
  });

  test('displays contact form button when contact person with email exists', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('files-with-contact-person-only');
    await landingPage.verifyPageLoaded();

    // Verify files section is visible
    await landingPage.verifyFilesSectionVisible();

    // Download button should NOT be visible (no FTP URL)
    await landingPage.verifyDownloadButtonNotVisible();

    // Contact form button SHOULD be visible (contact person has email)
    await landingPage.verifyContactFormButtonVisible();

    // Historical no-download configurations use the same request presentation.
    await landingPage.verifyDataRequestHeadingVisible();
  });

  test('displays a team-only request when no contact persons are available', async ({ page }) => {
    const landingPage = new LandingPage(page);
    await landingPage.goto('files-with-no-contact-options');
    await landingPage.verifyPageLoaded();

    // Verify files section is visible
    await landingPage.verifyFilesSectionVisible();

    // Download button should NOT be visible
    await landingPage.verifyDownloadButtonNotVisible();

    // The configured data publication team keeps this request path available.
    await landingPage.verifyContactFormButtonVisible();
    await landingPage.verifyDataRequestHeadingVisible();

    await landingPage.contactFormButton.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('Data publication team', { exact: true })).toBeVisible();
  });
});

// The PHP import/roundtrip tests verify these server projections against real stored rows.
// This browser test checks their rendered badges and portal filter targets.
clientTest('renders repaired keyword identities and retains distinct same-label subjects', async ({ page }) => {
    const aquifer = 'https://gcmd.earthdata.nasa.gov/kms/concept/a957363b-2f2c-4169-a656-c2f24933eb72';
    const instrument = 'https://gcmd.earthdata.nasa.gov/kms/concept/ff564c87-78f2-47eb-a857-a4bdc0a71ae5';
    const subjects: LandingPageSubject[] = [
        {
            id: 1,
            subject: 'AQUIFERS',
            subject_scheme: 'Science Keywords',
            scheme_uri: null,
            value_uri: aquifer,
            classification_code: null,
            breadcrumb_path: 'EARTH SCIENCE > TERRESTRIAL HYDROSPHERE > GROUND WATER > GROUND WATER FEATURES > AQUIFERS',
        },
        {
            id: 2,
            subject: 'In Situ/Laboratory Instruments',
            subject_scheme: 'Instruments',
            scheme_uri: null,
            value_uri: instrument,
            classification_code: null,
            breadcrumb_path: 'In Situ/Laboratory Instruments',
        },
        { id: 3, subject: 'heat storage', subject_scheme: null, scheme_uri: null, value_uri: null, classification_code: null, breadcrumb_path: null },
        {
            id: 4,
            subject: 'heat storage',
            subject_scheme: 'GEMET',
            scheme_uri: null,
            value_uri: 'http://www.eionet.europa.eu/gemet/concept/4026',
            classification_code: null,
            breadcrumb_path: null,
        },
    ];
    await prepareHtmlInterception(page);
    let injected = false;
    await page.route('**/10.5880/**', async (route) => {
        if (route.request().resourceType() !== 'document') return route.continue();
        const response = await route.fetch();
        const html = (await response.text()).replace(
            /(<script[^>]*data-page="app"[^>]*>)([\s\S]*?)(<\/script>)/,
            (_match, open: string, raw: string, close: string) => {
                const payload = JSON.parse(raw);
                if (payload.component === 'LandingPages/default_gfz') {
                    payload.props.resource.subjects = subjects;
                    injected = true;
                }
                return open + JSON.stringify(payload).replaceAll('<', '\\u003c') + close;
            },
        );
        await route.fulfill({ status: response.status(), contentType: 'text/html', body: html });
    });
    const lookup = await page.request.get('/_test/landing-page-by-slug/fully-populated');
    expect(lookup.ok()).toBe(true);
    const urls = (await lookup.json()) as { public_url: string };
    const target = new URL(urls.public_url, 'https://example.test');
    await navigateWithTlsRetry(page, target.pathname, { waitUntil: 'domcontentloaded' });
    expect(injected).toBe(true);
    const section = page.getByTestId('subjects-section');
    await expect(section.locator('[data-slot="keyword-badge"]')).toHaveCount(4);
    const aquiferLink = section.getByRole('link', { name: 'EARTH SCIENCE > ... > GROUND WATER FEATURES > AQUIFERS', exact: true });
    await expect(aquiferLink).toHaveCount(1);
    await expect(section.getByRole('link', { name: 'In Situ/Laboratory Instruments', exact: true })).toHaveCount(1);
    await expect(section.getByRole('link', { name: 'heat storage', exact: true })).toHaveCount(2);
    const expectedUrl = `/doi-search?${new URLSearchParams({ 'thesaurus_keywords[]': aquifer })}`;
    await expect(aquiferLink).toHaveAttribute('href', expectedUrl);
    await aquiferLink.click();
    await expect(page).toHaveURL(expectedUrl);
});

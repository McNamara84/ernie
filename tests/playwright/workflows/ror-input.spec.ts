import { expect, type Locator, type Page } from '@playwright/test';

import { test } from '../fixtures/authenticated';
import { fillEditorTitle } from '../helpers/editor-title';
import { navigateWithTlsRetry } from '../helpers/navigation';
import { waitForAccordionState } from '../helpers/test-helpers';

const ORIGINAL_AFFILIATION = 'GFZ Helmholtz Centre for Geosciences';
const EDITED_AFFILIATION = 'GFZ Helmholtz Centre for Geosciences, Potsdam, Germany';
const GFZ_ROR_ID = 'https://ror.org/04z8jg394';

interface AffiliationSection {
  addButtonName: RegExp;
  fieldTestId: string;
  inputTestId: string;
  label: string;
  rorBadgeTestId: string;
  triggerName: RegExp;
}

const sections: AffiliationSection[] = [
  {
    addButtonName: /Add First Author/i,
    fieldTestId: 'author-0-affiliations-field',
    inputTestId: 'author-0-affiliations-input',
    label: 'author',
    rorBadgeTestId: 'author-0-affiliations-ror-ids',
    triggerName: /Authors/i,
  },
  {
    addButtonName: /Add First Contributor/i,
    fieldTestId: 'contributor-0-affiliations-field',
    inputTestId: 'contributor-0-affiliations-input',
    label: 'contributor',
    rorBadgeTestId: 'contributor-0-affiliations-ror-ids',
    triggerName: /Contributors/i,
  },
];

async function mockRorAffiliations(page: Page) {
  await page.route('**/api/v1/ror-affiliations', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      status: 200,
      body: JSON.stringify([
        {
          prefLabel: ORIGINAL_AFFILIATION,
          rorId: GFZ_ROR_ID,
          otherLabel: ['GFZ', 'GeoForschungsZentrum Potsdam'],
        },
      ]),
    });
  });
}

async function expandAccordion(page: Page, triggerName: string | RegExp) {
  const trigger = page.locator('[data-slot="accordion-trigger"]', { hasText: triggerName }).first();
  await expect(async () => {
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
    await waitForAccordionState(trigger, true, { timeout: 1500 });
  }).toPass({ timeout: 15_000 });
}

async function addFundingReference(page: Page) {
  await expandAccordion(page, 'Funding References');
  const section = page.getByRole('region', { name: /Funding References/ });
  const empty = section.getByRole('status', { name: 'No funding references added' });
  await empty.getByRole('button', { name: 'Add Funding Reference', exact: true }).press('Enter');
  const input = section.getByLabel('Funder Name');
  await expect(input).toBeEditable();
  return input;
}

async function addFirstEntry(page: Page, section: AffiliationSection): Promise<Locator> {
  await expandAccordion(page, section.triggerName);

  const addButton = page.getByRole('button', { name: section.addButtonName }).first();
  await addButton.scrollIntoViewIfNeeded();
  await addButton.click();

  const field = page.getByTestId(section.fieldTestId);
  await field.waitFor({ state: 'visible', timeout: 10000 });
  return field;
}

async function selectGfzAffiliation(page: Page, field: Locator) {
  const tagInput = field.locator('.tagify__input').first();
  await tagInput.scrollIntoViewIfNeeded();
  await tagInput.click();
  await tagInput.fill('GFZ');

  const suggestion = page.locator('.tagify__dropdown__item', { hasText: ORIGINAL_AFFILIATION }).first();
  await suggestion.waitFor({ state: 'visible', timeout: 10000 });
  await suggestion.click();

  await expect(field.locator('.tagify__tag-text').first()).toHaveText(ORIGINAL_AFFILIATION);
}

async function startInlineTagEdit(page: Page, section: AffiliationSection, field: Locator): Promise<Locator> {
  const tagText = field.locator('.tagify__tag-text').first();
  await tagText.scrollIntoViewIfNeeded();
  await tagText.dblclick();

  const editableTagText = field
    .locator(
      [
        '.tagify__tag [contenteditable="true"]',
        '.tagify__tag[contenteditable="true"]',
        '.tagify__tag [contenteditable="plaintext-only"]',
        '.tagify__tag[contenteditable="plaintext-only"]',
      ].join(', '),
    )
    .first();
  try {
    await editableTagText.waitFor({ state: 'visible', timeout: 1500 });
  } catch {
    await page.getByTestId(section.inputTestId).evaluate((input) => {
      const tagify = (input as HTMLInputElement & {
        tagify?: {
          editTag?: (tagElement: HTMLElement) => void;
          getTagElms?: () => HTMLElement[];
        };
      }).tagify;
      const tagElement = tagify?.getTagElms?.()[0] ?? input.parentElement?.querySelector<HTMLElement>('.tagify__tag');

      if (!tagify?.editTag || !tagElement) {
        throw new Error('Unable to start Tagify inline editing for the affiliation tag.');
      }

      tagify.editTag(tagElement);
    });
    await editableTagText.waitFor({ state: 'visible', timeout: 5000 });
  }

  return editableTagText;
}

async function editGfzAffiliation(page: Page, section: AffiliationSection, field: Locator) {
  const editableTagText = await startInlineTagEdit(page, section, field);
  await editableTagText.fill(EDITED_AFFILIATION);
  await editableTagText.press('Enter');
}

async function expectEditedAffiliation(page: Page, section: AffiliationSection, field: Locator) {
  const tagText = field.locator('.tagify__tag-text').first();
  await expect(tagText).toHaveText(EDITED_AFFILIATION);
  await expect(page.getByTestId(section.inputTestId)).toHaveValue(EDITED_AFFILIATION);

  const visibleLabel = (await tagText.textContent())?.trim() ?? '';
  expect(visibleLabel).toBe(EDITED_AFFILIATION);
  expect(visibleLabel.startsWith('(')).toBe(false);

  const rorBadge = page.getByTestId(section.rorBadgeTestId);
  await expect(rorBadge).toContainText(EDITED_AFFILIATION);
  await expect(rorBadge).toContainText(GFZ_ROR_ID);
}

test.describe('Affiliation tag editing', () => {
  test.beforeEach(async ({ page }) => {
    page.setDefaultNavigationTimeout(60_000);
    await mockRorAffiliations(page);
    await navigateWithTlsRetry(page, '/editor', { waitUntil: 'domcontentloaded' });
  });

  for (const section of sections) {
    test(`keeps the edited GFZ ROR affiliation exact for ${section.label}s`, async ({ page }) => {
      const field = await addFirstEntry(page, section);

      await selectGfzAffiliation(page, field);
      await editGfzAffiliation(page, section, field);
      await expectEditedAffiliation(page, section, field);
    });
  }
});

test.describe('ROR identifiers in the editor', () => {
    const rorId = 'https://ror.org/04z8jg394';
    const secondRorId = 'https://ror.org/018mejw64';
    const catalog = [
        { prefLabel: 'GFZ Helmholtz Centre for Geosciences', rorId, otherLabel: ['GFZ'] },
        { prefLabel: 'Deutsche Forschungsgemeinschaft', rorId: secondRorId, otherLabel: ['DFG'] },
    ];



    test.beforeEach(async ({ page }) => {
        test.setTimeout(180_000);
        page.setDefaultNavigationTimeout(60_000);
        await page.route('**/api/v1/ror-affiliations', (route) => route.fulfill({ json: catalog }));
        await navigateWithTlsRetry(page, '/editor', { waitUntil: 'domcontentloaded' });
        await expect(page.getByTestId('main-title-input')).toBeVisible({ timeout: 60_000 });
    });

    for (const section of ['author', 'contributor'] as const) {
        test(`${section}: confirms IDs, preserves combined labels and keeps unresolved input across accordion changes`, async ({ page }) => {
            const name = section === 'author' ? 'Authors' : 'Contributors';
            await expandAccordion(page, name);
            await page.getByRole('button', { name: section === 'author' ? /Add First Author/i : /Add First Contributor/i }).click();
            const field = page.getByTestId(`${section}-0-affiliations-field`);
            const input = field.locator('.tagify__input');
            await input.fill('04z8jg394');
            await expect(field.getByRole('option')).toContainText(rorId);
            await page.getByTestId('main-title-input').click();
            await expect(field.locator('.tagify__tag')).toHaveCount(0);
            await field.getByRole('option').click();
            await expect(field.locator('.tagify__tag-text')).toHaveText(catalog[0].prefLabel);

            await input.fill(`My Institute (Unit A), Potsdam (${rorId})`);
            await input.press('Enter');
            await expect(field.locator('.tagify__tag-text')).toHaveText([catalog[0].prefLabel, 'My Institute (Unit A), Potsdam']);

            await input.fill('Unknown Institute (012345678)');
            // The check digit warning is a second status message, which follows later.
            const lookupStatus = field.getByRole('status').filter({ hasText: 'ROR ID not found in the local directory.' });
            await expect(lookupStatus).toBeVisible();
            const trigger = page.locator('[data-slot="accordion-trigger"]').filter({ hasText: name }).first();
            await trigger.click();
            await expect(field).toBeHidden();
            await trigger.click();
            await expect(input).toHaveText('Unknown Institute (012345678)');
            await expect(lookupStatus).toBeVisible();
            await field.getByRole('button', { name: 'Use name without ROR ID' }).press('Enter');
            await expect(field.locator('.tagify__tag-text')).toHaveText([catalog[0].prefLabel, 'My Institute (Unit A), Potsdam', 'Unknown Institute']);
        });

        test(`${section}: pastes a combined ROR entry and explicitly changes an existing ID`, async ({ page }) => {
            await expandAccordion(page, section === 'author' ? 'Authors' : 'Contributors');
            await page.getByRole('button', { name: section === 'author' ? /Add First Author/i : /Add First Contributor/i }).click();
            const field = page.getByTestId(`${section}-0-affiliations-field`);
            const input = field.locator('.tagify__input');
            await input.click();
            await input.evaluate((element, text) => {
                const data = new DataTransfer();
                data.setData('text/plain', text);
                const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
                // Firefox drops constructor-supplied clipboard data on synthetic events.
                Object.defineProperty(event, 'clipboardData', { value: data });
                element.dispatchEvent(event);
            }, `Custom (Unit A), Potsdam (${rorId})`);
            await expect(field.getByRole('option')).toContainText(rorId);
            await expect(field.locator('.tagify__tag')).toHaveCount(0);
            await input.press('Enter');
            await expect(field.locator('.tagify__tag-text')).toHaveText('Custom (Unit A), Potsdam');
            await field.locator('.tagify__tag-text').dblclick();
            const editing = field.locator('.tagify__tag [contenteditable="true"]');
            await editing.fill(`Replacement (${secondRorId})`);
            await expect(field.getByRole('option')).toContainText(secondRorId);
            await editing.press('Enter');
            await expect(field.locator('.tagify__tag-text')).toHaveText('Replacement');
            await expect(page.getByTestId(`${section}-0-affiliations-ror-ids`)).toContainText(secondRorId);
            await expect(page.getByTestId(`${section}-0-affiliations-ror-ids`)).not.toContainText(rorId);
            await input.fill('Unlinked A, Unlinked B');
            await input.press('Enter');
            await expect(field.locator('.tagify__tag-text')).toHaveText(['Replacement', 'Unlinked A', 'Unlinked B']);
        });
    }

    test('funding: confirms an exact ROR, saves custom name and round trips the identifier', async ({ page }) => {
        const title = `ROR entry regression ${Date.now()}`;
        await fillEditorTitle(page.getByTestId('main-title-input'), title);
        const input = await addFundingReference(page);
        await input.fill(`My Funding Institute (${rorId})`);
        await input.press('Escape');
        const rorOptions = page.getByRole('listbox', { name: 'ROR organization' }).getByRole('option');
        await expect(rorOptions).toHaveCount(0);
        await input.press('ArrowDown');
        await expect(rorOptions).toContainText(catalog[0].prefLabel);
        await input.press('Enter');
        await expect(input).toHaveValue('My Funding Institute');
        const responsePromise = page.waitForResponse(
            (response) => response.url().endsWith('/editor/resources/draft') && response.request().method() === 'POST',
        );
        await page.getByTestId('save-draft-button').click();
        const response = await responsePromise;
        expect(response.ok()).toBeTruthy();
        expect(response.request().postDataJSON().fundingReferences[0]).toMatchObject({
            funderName: 'My Funding Institute',
            funderIdentifier: rorId,
            funderIdentifierType: 'ROR',
        });
        const saved = (await response.json()) as { resource: { id: number } };
        await page.goto(`/editor?resourceId=${saved.resource.id}`);
        // Resource navigation finishes before the editor's option requests. Use
        // the same readiness budget as initial loading and verify persisted data.
        await expect(page.getByTestId('main-title-input')).toHaveValue(title, { timeout: 60_000 });
        await expandAccordion(page, 'Funding References');
        await expect(page.getByLabel('Funder Name', { exact: false })).toHaveValue('My Funding Institute');
        await expect(page.getByTestId('funding-reference-card')).toContainText(rorId);
    });

    test('blocks draft saves for unknown ROR IDs until explicitly discarded', async ({ page }) => {
        await fillEditorTitle(page.getByTestId('main-title-input'), 'Unconfirmed ROR must not be saved');
        const input = await addFundingReference(page);
        await input.fill('012345678');
        const requests: string[] = [];
        page.on('request', (request) => {
            if (request.method() === 'POST' && request.url().includes('/editor/resources')) requests.push(request.url());
        });
        await page.getByTestId('save-draft-button').click();
        await expect(page.getByText('Please finish the institution or funder input before saving.')).toBeVisible();
        await expect(input).toBeFocused();
        expect(requests).toHaveLength(0);
        // The check digit warning follows later and moves the button.
        await page.getByRole('button', { name: 'Discard ROR input' }).press('Enter');
        await expect(input).toHaveValue('');
    });
});

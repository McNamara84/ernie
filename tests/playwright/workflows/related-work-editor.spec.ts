import { expect, type Locator, type Page } from '@playwright/test';

import { test } from '../fixtures/authenticated';
import { fillEditorTitle } from '../helpers/editor-title';
import { expectRelatedWorkIdentifiers, openRelatedWorkSection, saveRelatedWorkDraft } from '../helpers/related-work-editor';

async function bounds(locator: Locator) {
    return locator.evaluate((element) => {
        const { top, bottom, left, right, height } = element.getBoundingClientRect();
        return { top, bottom, left, right, height };
    });
}

/**
 * E2E Tests for Related Work Identifier Type Auto-Detection
 *
 * These tests verify that the Related Work form correctly auto-detects
 * identifier types when users enter identifiers.
 *
 * Note: This is a SMOKE TEST suite with representative examples for each identifier type.
 * Comprehensive pattern testing is handled by Vitest unit tests in:
 * - tests/vitest/__tests__/identifier-type-detection.test.ts
 *
 * Test Strategy:
 * 1. Create a complete Related Work card
 * 2. Enter an identifier and leave the input field
 * 3. Verify the detected type and blur-driven enrichment in that card
 */

test.describe('Related Work Identifier Type Detection', () => {
    test.beforeEach(async ({ page }) => {
        await page.route('**/api/v1/related-identifiers/citation-label*', async (route) => {
            const requestUrl = new URL(route.request().url());
            const identifier = requestUrl.searchParams.get('identifier') ?? '';

            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    citation: `Resolved citation for ${identifier}`,
                    identifier,
                    identifier_type: requestUrl.searchParams.get('identifierType'),
                }),
            });
        });

        await page.goto('/editor');

        // Ensure Related Work section is open
        const relatedWorkSection = page.getByTestId('related-work-section');
        await relatedWorkSection.waitFor({ state: 'visible', timeout: 10000 });

        const isOpen = (await relatedWorkSection.getAttribute('data-state')) === 'open';
        if (!isOpen) {
            const trigger = page.getByTestId('related-work-accordion-trigger');
            await trigger.scrollIntoViewIfNeeded();
            await trigger.click();
            await expect(relatedWorkSection).toHaveAttribute('data-state', 'open', { timeout: 10000 });
        }

        const emptyState = page.getByTestId('related-work-empty-state');
        await expect(emptyState).toBeVisible({ timeout: 10000 });
        await emptyState.getByRole('button', { name: 'Add Related Work' }).click();
        await expect(page.getByTestId('related-work-0-identifier-input')).toBeVisible({ timeout: 10000 });
        await expect(page.getByLabel('Citation label')).toBeVisible();
    });

    /**
     * Helper function to add a related work and verify its identifier type
     */
    async function addRelatedWorkAndVerifyType(page: import('@playwright/test').Page, identifier: string, expectedType: string) {
        const identifierInput = page.getByTestId('related-work-0-identifier-input');
        await identifierInput.fill(identifier);
        await identifierInput.press('Tab');

        const typeBadge = page.getByTestId('identifier-type-badge').filter({ hasText: expectedType });
        await expect(typeBadge.first()).toBeVisible({ timeout: 5000 });
    }

    test('keeps the complete empty card when the Related Work section is collapsed and reopened', async ({ page }) => {
        await expect(page.getByRole('button', { name: 'Add Related Work' })).toBeDisabled();

        const trigger = page.getByTestId('related-work-accordion-trigger');
        await trigger.click();
        await expect(page.getByTestId('related-work-0-identifier-input')).toBeHidden();

        await trigger.click();
        await expect(page.getByTestId('related-work-0-identifier-input')).toBeVisible();
        await expect(page.getByLabel('Citation label')).toBeVisible();
    });

    test('resolves a DOI citation label and links the normalized identifier on blur', async ({ page }) => {
        const identifierInput = page.getByTestId('related-work-0-identifier-input');
        await identifierInput.fill('https://doi.org/10.5880/fidgeo.2025.072');
        await identifierInput.press('Tab');

        await expect(identifierInput).toHaveValue('10.5880/fidgeo.2025.072');
        await expect(page.getByLabel('Citation label')).toHaveValue('Resolved citation for 10.5880/fidgeo.2025.072');
        await expect(page.getByRole('link', { name: 'Open 10.5880/fidgeo.2025.072 in a new tab' })).toHaveAttribute(
            'href',
            'https://doi.org/10.5880/fidgeo.2025.072',
        );
        await expect(page.getByText(/Did you mean .* instead\?/i)).toHaveCount(0);
    });

    test('normalizes SWHID archive URLs and preserves qualifiers in the identifier link', async ({ page }) => {
        const core = 'swh:1:cnt:4d99d2d18326621ccdd70f5ea66c2e2ac236ad8b';
        const qualified = `${core};origin=https://example.org/Mixed/?a=1&b=2#readme;path=/src/Main%20File.c;lines=9-15`;
        const input = page.getByTestId('related-work-0-identifier-input');
        await input.fill(`https://archive.softwareheritage.org/browse/${core.toUpperCase()}` + qualified.slice(core.length));
        await input.press('Tab');
        await expect(input).toHaveValue(qualified);
        await expect(page.getByTestId('identifier-type-badge')).toHaveText('SWHID');
        await expect(page.getByLabel('Valid', { exact: true })).toBeVisible();
        const link = page.getByRole('link', { name: `Open ${qualified} in a new tab` });
        await expect(link).toHaveAttribute(
            'href',
            `https://archive.softwareheritage.org/${core};origin=https://example.org/Mixed/%3Fa=1%26b=2%23readme;path=/src/Main%2520File.c;lines=9-15`,
        );
        const target = new URL((await link.getAttribute('href'))!);
        expect(target.search).toBe('');
        expect(target.hash).toBe('');
        expect(decodeURIComponent(target.pathname.slice(1))).toBe(qualified);
        await expect(page.getByLabel('Citation label')).toHaveValue('');

        await input.fill(`${core};lines=15-9`);
        await input.press('Tab');
        await expect(page.getByTestId('identifier-type-badge')).toHaveText('SWHID');
        await expect(page.getByLabel('Invalid', { exact: true })).toBeVisible();
        await expect(page.getByRole('listitem').filter({ has: input }).getByRole('link')).toHaveCount(0);
    });

    test('shows two complete citation-first cards in a compact laptop window', async ({ page }) => {
        await page.setViewportSize({ width: 988, height: 676 });
        const section = page.getByTestId('related-work-section');
        const cards = section.getByRole('listitem');
        for (const [index, handle] of ['2142/103380', '2142/103381'].entries()) {
            if (index > 0) await section.getByRole('button', { name: 'Add Related Work', exact: true }).click();
            const label = cards.nth(index).getByRole('textbox', { name: 'Citation label' });
            const identifier = cards.nth(index).getByRole('textbox', { name: 'Identifier' });
            const citation = `Field study ${index + 1}\nSample collection (2026).`;
            await label.fill(citation);
            await identifier.pressSequentially(handle);
            await identifier.press('Tab');
            await expect(label).toHaveValue(citation);
        }

        const first = cards.first();
        // Firefox can finish scrolling the focused link after Tab. Align and measure the cards together.
        await expect(async () => {
            await first.evaluate((element) => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
            const [firstCard, second, floatingActions] = await Promise.all([
                bounds(first),
                bounds(cards.nth(1)),
                bounds(page.getByTestId('editor-floating-actions')),
            ]);
            // Scrolling can align a fractional CSS pixel beyond the edge of the viewport.
            for (const card of [firstCard, second]) {
                expect(Math.round(card.top)).toBeGreaterThanOrEqual(0);
                expect(Math.round(card.left)).toBeGreaterThanOrEqual(0);
                expect(Math.round(card.right)).toBeLessThanOrEqual(988);
                expect(Math.round(card.bottom)).toBeLessThanOrEqual(676);
            }
            expect(second.bottom).toBeLessThanOrEqual(floatingActions.top);
        }).toPass({ timeout: 5000 });

        const [citation, identifier, link, type, relation] = await Promise.all([
            bounds(first.getByRole('textbox', { name: 'Citation label' })),
            bounds(first.getByRole('textbox', { name: 'Identifier' })),
            bounds(first.getByRole('link', { name: 'Open 2142/103380 in a new tab' })),
            bounds(first.getByRole('combobox', { name: 'Type', exact: true })),
            bounds(first.getByRole('combobox', { name: 'Relation type' })),
        ]);
        expect(citation.bottom).toBeLessThan(identifier.top);
        expect(link.left).toBeGreaterThanOrEqual(identifier.right);
        expect(Math.abs(type.top - identifier.top)).toBeLessThanOrEqual(1);
        expect(Math.abs(relation.top - identifier.top)).toBeLessThanOrEqual(1);
        await expect(first.getByText('Preview', { exact: true })).toHaveCount(0);
    });

    test('stacks controls in a narrow card and exposes the identifier link in tab order', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const card = page.getByTestId('related-work-section').getByRole('listitem');
        const citation = card.getByRole('textbox', { name: 'Citation label' });
        const identifier = card.getByRole('textbox', { name: 'Identifier' });
        const type = card.getByRole('combobox', { name: 'Type', exact: true });
        await identifier.fill('2142/103380');
        const link = card.getByRole('link', { name: 'Open 2142/103380 in a new tab' });
        await expect(link).toBeVisible();
        const [inputBounds, typeBounds, cardBounds] = await Promise.all([bounds(identifier), bounds(type), bounds(card)]);
        expect(inputBounds.bottom).toBeLessThan(typeBounds.top);
        expect(cardBounds.left).toBeGreaterThanOrEqual(0);
        expect(cardBounds.right).toBeLessThanOrEqual(390);
        expect(await card.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);

        await citation.focus();
        await page.keyboard.press('Tab');
        await expect(identifier).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(link).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(type).toBeFocused();
    });

    test('keeps long citations scrollable at their initial height and supports manual resizing', async ({ page }) => {
        const citation = page.getByRole('textbox', { name: 'Citation label' });
        const text = Array.from({ length: 10 }, (_, index) => `Citation line ${index + 1}`).join('\n');
        const initial = await bounds(citation);
        await citation.fill(text);
        await expect(citation).toHaveValue(text);
        expect((await bounds(citation)).height).toBe(initial.height);
        const scroll = await citation.evaluate((element: HTMLTextAreaElement) => {
            element.scrollTop = element.scrollHeight;
            return { top: element.scrollTop, end: element.scrollHeight - element.clientHeight };
        });
        expect(scroll.top).toBeGreaterThan(0);
        expect(Math.abs(scroll.top - scroll.end)).toBeLessThanOrEqual(1);

        await citation.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
        const box = await bounds(citation);
        await expect(citation).toHaveCSS('resize', 'vertical');
        await page.mouse.move(box.right - 5, box.bottom - 5);
        await page.mouse.down();
        await page.mouse.move(box.right - 5, box.bottom + 35, { steps: 5 });
        await page.mouse.up();
        await expect.poll(async () => (await bounds(citation)).height).toBeGreaterThan(initial.height);
        await expect(citation).toHaveValue(text);
    });

    test('keeps the long relation-type dropdown stable in a compact viewport', async ({ page }) => {
        await page.setViewportSize({ width: 988, height: 676 });
        const trigger = page.locator('#related-work-0-relation-type');
        await trigger.scrollIntoViewIfNeeded();
        await trigger.click();

        const listbox = page.getByRole('listbox');
        await expect(listbox).toBeVisible();
        await listbox.evaluate(async (element) => {
            await Promise.allSettled(element.getAnimations({ subtree: true }).map((animation) => animation.finished));
        });
        const before = await listbox.boundingBox();
        expect(before).not.toBeNull();

        await listbox.hover();
        await page.mouse.wheel(0, 900);
        const after = await listbox.boundingBox();
        expect(after).not.toBeNull();
        const maximumSubpixelShift = 4;
        expect(Math.abs((after?.x ?? 0) - (before?.x ?? 0))).toBeLessThan(maximumSubpixelShift);
        expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(maximumSubpixelShift);
        expect((after?.y ?? 0) + (after?.height ?? 0)).toBeLessThanOrEqual(676);

        // Select the last option with the keyboard. When a list reaches its end, the arrow below it can
        // disappear and move the options. A mouse click during this move is released on another option
        // than it was pressed on and selects nothing.
        const lastRelationOption = page.getByRole('option').last();
        await page.keyboard.press('End');
        await expect(lastRelationOption).toBeFocused();
        await expect(lastRelationOption).toBeInViewport();
        const relationLabel = (await lastRelationOption.textContent())?.trim();
        expect(relationLabel).toBeTruthy();
        await lastRelationOption.press('Enter');
        await expect(trigger).toContainText(relationLabel ?? '');

        const resourceTypeTrigger = page.getByTestId('resource-type-select');
        await resourceTypeTrigger.scrollIntoViewIfNeeded();
        await resourceTypeTrigger.click();

        const resourceTypeListbox = page.getByRole('listbox');
        await expect(resourceTypeListbox).toBeVisible();
        await resourceTypeListbox.evaluate(async (element) => {
            await Promise.allSettled(element.getAnimations({ subtree: true }).map((animation) => animation.finished));
        });
        const resourceTypeBounds = await resourceTypeListbox.boundingBox();
        expect(resourceTypeBounds).not.toBeNull();
        expect((resourceTypeBounds?.y ?? 0) + (resourceTypeBounds?.height ?? 0)).toBeLessThanOrEqual(676);

        const lastResourceTypeOption = page.getByRole('option').last();
        await page.keyboard.press('End');
        await expect(lastResourceTypeOption).toBeFocused();
        await expect(lastResourceTypeOption).toBeInViewport();
        const resourceTypeLabel = (await lastResourceTypeOption.textContent())?.trim();
        expect(resourceTypeLabel).toBeTruthy();
        await lastResourceTypeOption.press('Enter');
        await expect(resourceTypeTrigger).toContainText(resourceTypeLabel ?? '');
    });

    // =========================================================================
    // DOI Detection - Most common identifier type
    // =========================================================================
    test.describe('DOI Detection', () => {
        test('detects bare DOI format', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, '10.5880/fidgeo.2025.072', 'DOI');
        });

        test('detects DOI with https://doi.org URL', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'https://doi.org/10.5880/fidgeo.2026.001', 'DOI');
        });

        test('detects DOI with doi: prefix', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'doi:10.1371/journal.pbio.0020449', 'DOI');
        });

        test('detects DOI with legacy dx.doi.org URL', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'https://dx.doi.org/10.5880/fidgeo.2025.072', 'DOI');
        });
    });

    // =========================================================================
    // ARK Detection - Important for cultural heritage institutions
    // =========================================================================
    test.describe('ARK Detection', () => {
        test('detects compact ARK format', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'ark:12148/btv1b8449691v/f29', 'ARK');
        });

        test('detects ARK with resolver URL (n2t.net)', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'https://n2t.net/ark:/12148/btv1b8449691v/f29', 'ARK');
        });
    });

    // =========================================================================
    // arXiv Detection - Common for preprints
    // =========================================================================
    test.describe('arXiv Detection', () => {
        test('detects new format arXiv ID', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, '2501.13958', 'arXiv');
        });

        test('detects arXiv with prefix', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'arXiv:2501.13958v3', 'arXiv');
        });

        test('detects arXiv URL', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'https://arxiv.org/abs/2501.13958', 'arXiv');
        });
    });

    // =========================================================================
    // Handle Detection - Used by many data repositories
    // =========================================================================
    test.describe('Handle Detection', () => {
        test('detects bare Handle format', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, '2142/103380', 'Handle');
        });

        test('detects Handle with extended prefix (FDO)', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, '21.T11998/0000-001A-3905-1', 'Handle');
        });

        test('detects Handle URL', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'https://hdl.handle.net/2142/103380', 'Handle');
        });

        test('detects hdl:// protocol', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'hdl://2142/103380', 'Handle');
        });
    });

    // =========================================================================
    // URL Detection - Fallback for web resources
    // =========================================================================
    test.describe('URL Detection', () => {
        test('detects generic HTTPS URL', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'https://www.gfz-potsdam.de/research', 'URL');
        });

        test('detects HTTP URL', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'http://example.org/resource/123', 'URL');
        });
    });

    // =========================================================================
    // ISBN Detection - For books and publications
    // =========================================================================
    test.describe('ISBN Detection', () => {
        test('detects ISBN-13', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, '9780141026626', 'ISBN');
        });

        test('detects ISBN-13 with hyphens', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, '978-0-141-02662-6', 'ISBN');
        });

        test('detects ISBN-10', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, '0141026626', 'ISBN');
        });
    });

    // =========================================================================
    // Other Identifier Types - One representative test each
    // =========================================================================
    test.describe('Other Identifier Types', () => {
        test('detects PMID', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'PMID:12345678', 'PMID');
        });

        test('detects EISSN (standard ISSN format)', async ({ page }) => {
            // Note: Standard ISSN format (XXXX-XXXX) is detected as EISSN
            await addRelatedWorkAndVerifyType(page, '0317-8471', 'EISSN');
        });

        test('detects URN', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'urn:nbn:de:kobv:83-opus-12345', 'URN');
        });

        test('detects bibcode', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, '2023Natur.123..456A', 'bibcode');
        });

        test('detects EAN-13 (non-ISBN)', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, '4006381333931', 'EAN13');
        });

        test('detects IGSN', async ({ page }) => {
            await addRelatedWorkAndVerifyType(page, 'IGSN:AU1234', 'IGSN');
        });
    });
});

type StoredWork = { identifier: string; citation_label: string | null };

async function openSaved(page: Page, resourceId: number): Promise<StoredWork[]> {
    const loaded = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/editor' && Boolean(response.request().headers()['x-editor-load-token']),
    );
    await page.goto(`/editor?resourceId=${resourceId}`);
    const payload = await (await loaded).json();
    await expect(page.getByTestId('main-title-input')).toBeVisible({ timeout: 60_000 });
    return payload.props.relatedWorks;
}

test('preserves insertion order through saves, displays stored labels on reopen, and edits the correct rows', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto('/editor');
    await expect(page.getByTestId('main-title-input')).toBeVisible({ timeout: 60_000 });
    await fillEditorTitle(page.getByTestId('main-title-input'), `Related work ordering ${Date.now()}`);
    const section = await openRelatedWorkSection(page);
    const initial = [
        { identifier: 'ark:/12345/z', label: 'Zulu' },
        { identifier: 'ark:/12345/ten', label: 'Work 10' },
        { identifier: 'ark:/12345/empty', label: '' },
        { identifier: 'ark:/12345/a', label: 'Alpha' },
        { identifier: 'ark:/12345/two', label: 'Work 2' },
    ];
    const inputs = section.getByTestId(/related-work-\d+-identifier-input/);
    for (const [index, entry] of initial.entries()) {
        await section.getByRole('button', { name: 'Add Related Work', exact: true }).click();
        await inputs.nth(index).fill(entry.identifier);
        if (entry.label) await section.getByLabel('Citation label', { exact: true }).nth(index).fill(entry.label);
    }
    const originalOrder = initial.map(({ identifier }) => identifier);
    const firstSave = await saveRelatedWorkDraft(page);
    expect(firstSave.submitted.relatedIdentifiers.map((work: { identifier: string }) => work.identifier)).toEqual(originalOrder);
    await expectRelatedWorkIdentifiers(inputs, originalOrder);

    const resourceId = firstSave.data.resource.id;
    expect((await openSaved(page, resourceId)).map(({ identifier }) => identifier)).toEqual(originalOrder);
    await openRelatedWorkSection(page);
    await expectRelatedWorkIdentifiers(inputs, [originalOrder[2], originalOrder[3], originalOrder[4], originalOrder[1], originalOrder[0]]);
    await expect(section.getByRole('button', { name: /Reorder related work/ })).toHaveCount(0);
    await section.getByLabel('Citation label', { exact: true }).nth(1).fill('ZZZ edited');
    await section.getByRole('listitem').nth(3).getByRole('button', { name: 'Remove related work', exact: true }).click();

    await section.getByRole('button', { name: 'Import from CSV', exact: true }).click();
    await section.locator('#csv-upload').setInputFiles({
        name: 'related-works.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('identifier,identifier_type,relation_type\nark:/12345/new-z,ARK,References\nark:/12345/new-a,ARK,Cites'),
    });
    await section.getByRole('button', { name: /Import 2/ }).click();
    const sessionOrder = [originalOrder[2], originalOrder[3], originalOrder[4], originalOrder[0], 'ark:/12345/new-z', 'ark:/12345/new-a'];
    await expectRelatedWorkIdentifiers(inputs, sessionOrder);
    const trigger = section.getByTestId('related-work-accordion-trigger');
    await trigger.click();
    await trigger.click();
    await expectRelatedWorkIdentifiers(inputs, sessionOrder);

    const secondSave = await saveRelatedWorkDraft(page);
    const expectedStoredOrder = [originalOrder[0], originalOrder[2], originalOrder[3], originalOrder[4], 'ark:/12345/new-z', 'ark:/12345/new-a'];
    expect(secondSave.submitted.relatedIdentifiers.map((work: { identifier: string }) => work.identifier)).toEqual(expectedStoredOrder);
    const stored = await openSaved(page, resourceId);
    expect(stored.map(({ identifier }) => identifier)).toEqual(expectedStoredOrder);
    expect(stored.find(({ identifier }) => identifier === originalOrder[3])?.citation_label).toBe('ZZZ edited');
    await openRelatedWorkSection(page);
    await expectRelatedWorkIdentifiers(inputs, [originalOrder[2], 'ark:/12345/new-z', 'ark:/12345/new-a', originalOrder[4], originalOrder[0], originalOrder[3]]);
});

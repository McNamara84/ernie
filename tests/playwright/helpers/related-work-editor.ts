import { expect, type Locator, type Page } from '@playwright/test';

export async function expectRelatedWorkIdentifiers(inputs: Locator, expected: string[]) {
    await expect(inputs).toHaveCount(expected.length);
    await expect.poll(() => inputs.evaluateAll((elements) => elements.map((element) => (element as HTMLInputElement).value))).toEqual(expected);
}

export async function openRelatedWorkSection(page: Page) {
    const section = page.getByTestId('related-work-section');
    const trigger = section.getByTestId('related-work-accordion-trigger');
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
    return section;
}

export async function saveRelatedWorkDraft(page: Page) {
    const saved = page.waitForResponse(
        (response) =>
            new URL(response.url()).pathname === '/editor/resources/draft' &&
            response.request().method() === 'POST' &&
            response.request().postDataJSON().intent === 'save-draft',
    );
    await page.getByTestId('save-draft-button').click();
    const response = await saved;
    expect(response.ok()).toBeTruthy();
    await expect(page.getByTestId('save-draft-button')).toBeEnabled();
    return { data: await response.json(), submitted: response.request().postDataJSON() };
}

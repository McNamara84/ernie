import { expect, type Locator, test } from '@playwright/test';

/**
 * Fill the main title as the first input after the editor has loaded.
 *
 * On CI, WebKit has occasionally lost this first text: fill() reported success and
 * the field had focus, but it still showed its previous value. The title is filled
 * a second time only in that case. The repeat is recorded as an annotation in the
 * HTML report, and any other value or a second loss fails the test here.
 */
export async function fillEditorTitle(titleInput: Locator, title: string) {
    const previousTitle = await titleInput.inputValue();
    await titleInput.fill(title);

    if (previousTitle !== title && (await titleInput.inputValue()) === previousTitle) {
        test.info().annotations.push({
            type: 'editor-title-refilled',
            description: 'The first title entered after loading the editor was lost and has been entered again.',
        });
        await titleInput.fill(title);
    }

    await expect(titleInput).toHaveValue(title);
}

import { expect, type Locator, type Page } from '@playwright/test';

import { test } from '../fixtures/authenticated';

type EditorDate = { dateType: string; dateMode: 'single' | 'range'; startDate: string; endDate: string };

const reportedDates: EditorDate[] = [
    { dateType: 'other', dateMode: 'range', startDate: '2006', endDate: '2099' },
    { dateType: 'collected', dateMode: 'range', startDate: '2100', endDate: '2299' },
    { dateType: 'collected', dateMode: 'range', startDate: '1861', endDate: '2005' },
    { dateType: 'collected', dateMode: 'range', startDate: '1661', endDate: '1860' },
    { dateType: 'created', dateMode: 'single', startDate: '2017', endDate: '' },
];

async function openDates(page: Page) {
    const trigger = page.locator('[data-slot="accordion-trigger"]').filter({ hasText: 'Important dates for your dataset.' });
    await expect(trigger).toBeVisible({ timeout: 45000 });
    if ((await trigger.getAttribute('aria-expanded')) === 'false') await trigger.click();
    return trigger.locator('xpath=ancestor::*[@data-slot="accordion-item"][1]');
}

async function prefillDates(page: Page, dates: EditorDate[]) {
    const query = new URLSearchParams({
        'titles[0][title]': 'Historical observations and future climate projections',
        'titles[0][titleType]': 'main-title',
    });
    dates.forEach((date, index) => Object.entries(date).forEach(([key, value]) => query.set('dates[' + index + '][' + key + ']', value)));
    await page.goto('/editor?' + query.toString());
    return openDates(page);
}

async function saveDraft(page: Page) {
    const save = page.getByTestId('save-draft-button');
    await expect(save).toBeEnabled();
    const [saved] = await Promise.all([
        page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/editor/resources/draft'),
        save.click(),
    ]);
    expect(saved.ok()).toBe(true);
    const body = await saved.json();
    await expect(save).toBeEnabled();
    return { payload: saved.request().postDataJSON(), id: body.resource.id as number };
}

test.describe('Date validation in the German locale', () => {
    test.use({ viewport: { width: 1129, height: 946 }, locale: 'de-DE', timezoneId: 'Europe/Berlin' });

    test('saves a German date as ISO after browsing historical years and restores its localized value', async ({ page }) => {
        const section = await prefillDates(page, []);
        await section.getByRole('button', { name: 'Add Date', exact: true }).click();
        const date = section.getByRole('textbox', { name: 'Date', exact: true });
        await date.fill('24.09.2020');
        await date.blur();
        await expect(date).toHaveValue('24.09.2020');

        await section.getByRole('button', { name: 'Choose date', exact: true }).click();
        const year = page.locator('[data-slot="popover-content"][data-state="open"]').getByRole('spinbutton', { name: 'Year' });
        await year.fill('1661');
        await year.press('Enter');
        await expect(year).toHaveValue('1661');
        await year.press('Escape');
        await expect(year).toBeHidden();

        const { id, payload } = await saveDraft(page);
        expect(payload.dates[0].startDate).toBe('2020-09-24');
        await page.goto('/editor?resourceId=' + id);
        const reopened = await openDates(page);
        await expect(reopened.getByRole('textbox', { name: 'Date', exact: true })).toHaveValue('24.09.2020', { timeout: 60_000 });
    });

    test('removes the only date from a saved draft and can add a date after reopening', async ({ page }) => {
        await prefillDates(page, [{ dateType: 'created', dateMode: 'single', startDate: '2017', endDate: '' }]);
        const { id } = await saveDraft(page);
        await page.goto('/editor?resourceId=' + id);
        const section = await openDates(page);
        await expect(section.getByRole('textbox', { name: 'Date', exact: true })).toHaveValue('2017');
        await section.getByRole('button', { name: 'Remove date', exact: true }).click();
        await expect(section.getByRole('status', { name: 'No dates added' })).toBeVisible();

        const saved = await saveDraft(page);
        expect(saved.id).toBe(id);
        expect(saved.payload.dates).toEqual([]);
        await page.reload();
        const reopened = await openDates(page);
        const empty = reopened.getByRole('status', { name: 'No dates added' });
        await expect(empty).toBeVisible();
        await empty.getByRole('button', { name: 'Add Date', exact: true }).click();
        await expect(reopened.getByRole('textbox', { name: 'Date', exact: true })).toBeEditable();
        await expect(reopened.getByRole('button', { name: 'Remove date', exact: true })).toBeEnabled();
    });

    test('saves and reopens the five reported date rows without validation errors or precision loss', async ({ page }, testInfo) => {
        const section = await prefillDates(page, reportedDates);
        const { payload, id } = await saveDraft(page);
        expect(payload.dates).toEqual(reportedDates.map((date) => ({ ...date, endDate: date.endDate || null })));
        expect(payload.accessLevel).toBe('open');
        await expect(section.getByText('Date validation issues', { exact: true })).toHaveCount(0);
        await page.goto('/editor?resourceId=' + id);
        const reopened = await openDates(page);
        // Saved rows are ordered by date type, so compare their values independently of their position.
        await expect
            .poll(() =>
                reopened.locator('fieldset').evaluateAll((rows) =>
                    rows.flatMap((row) => {
                        const start = row.querySelector<HTMLInputElement>('input[aria-label="Start Date"], input[aria-label="Date"]');
                        const type = row.querySelector('[role="combobox"]');
                        if (!start || !type) return [];
                        return [
                            {
                                dateType: type.textContent?.trim().toLowerCase(),
                                dateMode: start.getAttribute('aria-label') === 'Start Date' ? 'range' : 'single',
                                startDate: start.value,
                                endDate: row.querySelector<HTMLInputElement>('input[aria-label="End Date"]')?.value ?? '',
                            },
                        ];
                    }),
                ),
            )
            .toEqual(expect.arrayContaining(reportedDates));
        await testInfo.attach('historical-and-projected-dates', { body: await reopened.screenshot(), contentType: 'image/png' });
    });

    test('revalidates a future period when changing its type and preserves open access for Valid', async ({ page }) => {
        const section = await prefillDates(page, [{ dateType: 'collected', dateMode: 'range', startDate: '2100', endDate: '2299' }]);
        const type = section.getByRole('combobox', { name: 'Date Type', exact: true });
        await type.click();
        await page.getByRole('option', { name: 'Created', exact: true }).click();
        await page.getByTestId('save-draft-button').click();
        const alert = section.getByRole('alert').filter({ hasText: 'Date validation issues' });
        await expect(alert.getByRole('listitem')).toHaveCount(2);
        await expect(section.getByRole('textbox', { name: 'Start Date', exact: true })).toHaveValue('2100');
        // ERNIE focuses the section with the errors and scrolls there smoothly. Keys reach
        // the select while the page is still moving; a click could miss it.
        await expect(section.locator('[data-slot="accordion-trigger"]')).toBeFocused();
        await type.press('Enter');
        await page.getByRole('option', { name: 'Valid', exact: true }).press('Enter');
        await expect(type).toHaveText('Valid');
        await expect(alert).toHaveCount(0);
        const { payload } = await saveDraft(page);
        expect(payload.accessLevel).toBe('open');
        expect(payload.dates).toEqual([{ dateType: 'valid', dateMode: 'range', startDate: '2100', endDate: '2299' }]);
    });

    test('opens early and far-future calendar years and commits only a selected day', async ({ page }) => {
        const section = await prefillDates(page, [{ dateType: 'collected', dateMode: 'range', startDate: '0001-01-01', endDate: '9999-12-31' }]);
        const start = section.getByRole('textbox', { name: 'Start Date', exact: true });
        const end = section.getByRole('textbox', { name: 'End Date', exact: true });
        await section.getByRole('button', { name: 'Choose start date', exact: true }).click();
        const picker = page.locator('[data-slot="popover-content"][data-state="open"]');
        const year = picker.getByRole('spinbutton', { name: 'Year', exact: true });
        await expect(year).toHaveValue('1');
        await expect(picker.getByRole('button', { name: 'Go to the Previous Month' })).toHaveAttribute('aria-disabled', 'true');
        await year.fill('1661');
        await year.press('Enter');
        await expect(start).toHaveValue('01.01.0001');
        const label = await page.evaluate(() => new Date(1661, 0, 2).toLocaleDateString());
        await picker.locator('button[data-day="' + label + '"]').click();
        await expect(start).toHaveValue('02.01.1661');
        await expect(page.locator('[data-slot="popover-content"] [data-slot="calendar"]')).toBeHidden();
        await section.getByRole('button', { name: 'Choose end date', exact: true }).click();
        await expect(year).toHaveValue('9999');
        await expect(picker.getByRole('button', { name: 'Go to the Next Month' })).toHaveAttribute('aria-disabled', 'true');
        await expect(picker.getByRole('option')).toHaveCount(12);
        await page.keyboard.press('Escape');
        await expect(end).toHaveValue('31.12.9999');
        const { payload } = await saveDraft(page);
        expect(payload.dates).toEqual([{ dateType: 'collected', dateMode: 'range', startDate: '1661-01-02', endDate: '9999-12-31' }]);
    });
});

function calendar(page: Page) {
    return page.locator('[data-slot="popover-content"] [data-slot="calendar"]');
}

function calendarYear(page: Page) {
    return page.locator('[data-slot="popover-content"][data-state="open"]').getByRole('spinbutton', { name: 'Year', exact: true });
}

async function chooseMonthAndYear(page: Page, month: string, year: string) {
    const picker = calendar(page);
    const monthSelect = picker.getByRole('combobox', { name: 'Choose the Month' });
    const yearInput = calendarYear(page);

    // selectOption alone bypasses the navigation overlay that caused #1461.
    await monthSelect.click({ trial: true });
    await yearInput.click({ trial: true });
    await yearInput.fill(year);
    await yearInput.press('Enter');
    await monthSelect.selectOption(month);
    await expect(monthSelect).toHaveValue(month);
    await expect(yearInput).toHaveValue(year);
    // selectOption writes the select value itself; wait until the calendar renders that month.
    await expect(await dayButton(page, Number(year), Number(month), 15)).toBeVisible();
    await expect(picker).toBeVisible();
}

async function dayButton(page: Page, year: number, month: number, day: number) {
    // data-day uses the browser's locale, which can differ from the Node host.
    const label = await page.evaluate(
        ([year, month, day]) => {
            const date = new Date(0);
            date.setHours(0, 0, 0, 0);
            date.setFullYear(year, month, day);
            return date.toLocaleDateString();
        },
        [year, month, day],
    );
    return calendar(page).locator(`button[data-day="${label}"]`);
}

async function chooseDay(page: Page, input: Locator, year: number, month: number, day: number, expected: string) {
    await (await dayButton(page, year, month, day)).click();
    await expect(input).toHaveValue(expected);
    await expect(calendar(page)).toBeHidden();
}

async function chooseDateType(page: Page, name: string) {
    const trigger = page.getByRole('combobox', { name: 'Date Type', exact: true });
    await trigger.click();
    await page.getByRole('option', { name, exact: true }).click();
    await expect(trigger).toBeFocused();
}

test.describe('Editor calendar dropdowns', () => {
    test.use({ timezoneId: 'Europe/Berlin' });

    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-10-12T12:00:00Z'));
        await prefillDates(page, [{ dateType: 'collected', dateMode: 'single', startDate: '', endDate: '' }]);
        await chooseDateType(page, 'Created');
    });

    for (const scenario of [
        { name: 'existing ISO date on desktop', locale: 'en-GB', width: 1280, initial: '2020-09-24', expected: '1900-02-02' },
        { name: 'empty German date on mobile', locale: 'de-DE', width: 375, initial: '', expected: '02.02.1900' },
    ]) {
        test.describe(scenario.name, () => {
            test.use({ locale: scenario.locale, viewport: { width: scenario.width, height: 900 } });

            test('can click month and year controls and arrows before committing a historical day', async ({ page }) => {
                const input = page.getByRole('textbox', { name: 'Date', exact: true });
                if (scenario.initial) {
                    await input.fill(scenario.initial);
                    await input.blur();
                }
                await expect(input).toHaveValue(scenario.initial);
                const trigger = page.getByRole('button', { name: 'Choose date', exact: true });
                await trigger.click();
                await chooseMonthAndYear(page, '1', '1900');
                await expect(input).toHaveValue(scenario.initial);

                await calendar(page).getByRole('button', { name: 'Go to the Next Month' }).click();
                await expect(calendar(page).getByRole('combobox', { name: 'Choose the Month' })).toHaveValue('2');
                await calendar(page).getByRole('button', { name: 'Go to the Previous Month' }).click();
                await expect(calendar(page).getByRole('combobox', { name: 'Choose the Month' })).toHaveValue('1');
                await chooseDay(page, input, 1900, 1, 2, scenario.expected);

                await trigger.click();
                await expect(calendar(page).getByRole('combobox', { name: 'Choose the Month' })).toHaveValue('1');
                await expect(calendarYear(page)).toHaveValue('1900');
                await page.keyboard.press('Escape');
                await expect(calendar(page)).toBeHidden();
                await expect(trigger).toBeFocused();
            });
        });
    }

    test('keeps start and end calendar selections independent in a period', async ({ page }) => {
        await page.getByRole('radio', { name: 'Period', exact: true }).click();
        const start = page.getByRole('textbox', { name: 'Start Date', exact: true });
        const end = page.getByRole('textbox', { name: 'End Date', exact: true });

        await page.getByRole('button', { name: 'Choose start date', exact: true }).click();
        await chooseMonthAndYear(page, '1', '1900');
        await chooseDay(page, start, 1900, 1, 2, '1900-02-02');
        await expect(end).toHaveValue('');

        await page.getByRole('button', { name: 'Choose end date', exact: true }).click();
        await chooseMonthAndYear(page, '1', '1900');
        await chooseDay(page, end, 1900, 1, 3, '1900-02-03');
        await expect(start).toHaveValue('1900-02-02');
    });

    test('preserves the earliest date and blocks future ordinary dates', async ({ page }) => {
        await page.getByRole('button', { name: 'Choose date', exact: true }).click();
        await chooseMonthAndYear(page, '0', '1');
        await expect(calendar(page).getByRole('button', { name: 'Go to the Previous Month' })).toHaveAttribute('aria-disabled', 'true');
        await expect(calendarYear(page)).toHaveAttribute('min', '1');
        await expect(await dayButton(page, 0, 11, 31)).toHaveCount(0);
        await expect(await dayButton(page, 1, 0, 1)).toBeEnabled();

        await chooseMonthAndYear(page, '9', '2026');
        await expect(calendar(page).getByRole('button', { name: 'Go to the Next Month' })).toHaveAttribute('aria-disabled', 'true');
        await expect(calendarYear(page)).toHaveAttribute('max', '2026');
        await expect(await dayButton(page, 2026, 9, 12)).toBeEnabled();
        await expect(await dayButton(page, 2026, 9, 13)).toBeDisabled();
    });

    test('can navigate to and choose a future Available date', async ({ page }) => {
        await chooseDateType(page, 'Available');
        const input = page.getByRole('textbox', { name: 'Date', exact: true });
        await page.getByRole('button', { name: 'Choose date', exact: true }).click();
        await chooseMonthAndYear(page, '0', '2299');
        await expect(input).toHaveValue('');
        await expect(calendarYear(page)).toHaveAttribute('max', '9999');
        await chooseDay(page, input, 2299, 0, 15, '2299-01-15');
    });

    test('supports keyboard month selection and returns focus when dismissed', async ({ page }) => {
        const input = page.getByRole('textbox', { name: 'Date', exact: true });
        await input.fill('2020-09-24');
        await input.blur();
        const trigger = page.getByRole('button', { name: 'Choose date', exact: true });
        await trigger.focus();
        await page.keyboard.press('Enter');
        const month = calendar(page).getByRole('combobox', { name: 'Choose the Month' });
        const year = calendarYear(page);
        await month.focus();
        await month.press('ArrowDown');
        await expect(month).toHaveValue('9');
        await year.focus();
        await expect(year).toBeFocused();
        await year.press('ArrowDown');
        await year.press('Enter');
        await expect(year).toHaveValue('2019');
        await expect(input).toHaveValue('2020-09-24');
        await page.keyboard.press('Escape');
        await expect(calendar(page)).toBeHidden();
        await expect(trigger).toBeFocused();
    });
});

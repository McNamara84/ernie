import { vi } from 'vitest';

import ApplicationLogsPanel from '@/pages/Logs/components/application-logs-panel';

import { expect, page, render, test } from '../helpers/test';

vi.mock('@inertiajs/react', () => ({ router: { get: vi.fn(), delete: vi.fn(), reload: vi.fn() } }));

const title = 'Core section 5071_1_A of the drilling campaign in the eastern part of the crater lake with a very long title';
const entry = { timestamp: '2026-12-30 14:03:11', level: 'info', context: '', line_number: 1 };
const logs = [
    {
        ...entry,
        entry_id: 'activity',
        message: `User Maximiliane Musterfrau-Beispielhausen (ID 12) updated metadata in the Data Editor for IGSN #4711, "${title}". Changed fields: Titles, Geo locations.`,
        activity: { dataset_path: '/editor?resourceId=4711', doi_url: null },
    },
    {
        ...entry,
        entry_id: 'technical',
        message: `IGSN CSV import finished {"filename":"${'very_long_file_name_without_a_break_'.repeat(8)}.csv","status":"failed"}`,
        activity: null,
    },
];

// 990 px leaves the table the same room as a 1280 px wide window with an open sidebar.
test.each([390, 990, 1440])('keeps long messages beside the delete button in a %i px wide window', async (width) => {
    await page.viewport(width, 900);
    await render(
        <ApplicationLogsPanel
            logs={logs}
            pagination={{ current_page: 1, last_page: 1, per_page: 50, total: logs.length }}
            filters={{ level: null, search: null, per_page: 50 }}
            available_levels={['info']}
            can_delete
            can_delete_all_resources={false}
        />,
    );
    await expect.element(page.getByRole('table')).toBeVisible();

    const table = document.querySelector('[data-slot="table-container"]')!;
    for (const { message } of logs) {
        const text = page.getByText(message).element();
        const button = text.closest('tr')!.querySelector('button')!;
        // Text that is wider than its box runs into the next column.
        expect(text.scrollWidth).toBeLessThanOrEqual(text.clientWidth);
        expect(text.getBoundingClientRect().right).toBeLessThanOrEqual(button.getBoundingClientRect().left);
        expect(text.clientWidth).toBeGreaterThanOrEqual(240);
        if (width > 390) {
            expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(table.getBoundingClientRect().right);
        }
    }
});

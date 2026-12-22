import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, type Page } from '@playwright/test';

import type { Community } from '../../../resources/js/types/communities';
import { prepareHtmlInterception } from './navigation';

export const communities: Community[] = JSON.parse(readFileSync(resolve(process.cwd(), 'resources/data/communities.json'), 'utf8'));

/** Exercise the complete editorial catalogue without changing the development database.
 * Backend integration tests independently verify live facet selection and the public props.
 */
export async function useCommunityCatalogue(page: Page, entries: Community[] = communities) {
    await prepareHtmlInterception(page);
    await page.route(/\/communities(?:\/description)?(?:\?[^#]*)?$/, async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        const replaceProps = (json: string) => {
            const payload = JSON.parse(json);
            payload.props.communities = entries;
            return JSON.stringify(payload).replaceAll('<', '\\u003c');
        };
        if (response.headers()['content-type']?.includes('application/json')) {
            await route.fulfill({ response, body: replaceProps(body) });
        } else {
            const script = /(<script\b[^>]*data-page="app"[^>]*>)([\s\S]*?)(<\/script>)/;
            expect(body).toMatch(script);
            await route.fulfill({ response, body: body.replace(script, (_match, start, json, end) => start + replaceProps(json) + end) });
        }
    });
}

export async function openCommunities(page: Page, path = '/communities') {
    // WebKit repeats the fragment navigation when a stylesheet arrives after the first render. That
    // scrolls the page and moves the keyboard starting point, so tests need the completed page load.
    const navigate = () => page.goto(path, { waitUntil: 'load' });
    const response = await navigate().catch((error: unknown) => {
        if (!(error instanceof Error) || !error.message.includes('SSL connect error')) throw error;
        return navigate();
    });
    await expect(
        page.getByRole('heading', { level: 1, name: path.includes('/description') ? 'Community Descriptions' : 'Communities', exact: true }),
    ).toBeVisible();
    return response;
}

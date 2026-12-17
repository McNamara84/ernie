import { SampleFamilySection } from '@/pages/LandingPages/components/SampleFamilySection';
import type { LandingPageIgsnFamilyNode } from '@/types/landing-page';

import { expect, page, render, test } from '../helpers/test';

const sample: LandingPageIgsnFamilyNode = {
    resource_id: 4,
    name: '5071_1_A_303R_4_W:10-20',
    igsn: 'ICDP5071EXSS001',
    sample_type: 'Individual Sample',
    landing_page: null,
    children: [],
};
const root = ['Hole', 'Core', 'Core Section'].reduceRight<LandingPageIgsnFamilyNode>(
    (child, type, i) => ({
        resource_id: i + 1,
        name: type,
        igsn: null,
        sample_type: type,
        landing_page: { public_url: '/sample/' + (i + 1) },
        children: [child],
    }),
    sample,
);

for (const width of [388, 280]) {
    test('keeps a deeply nested current sample readable in a ' + width + 'px card', async () => {
        await render(
            <div style={{ width }}>
                <SampleFamilySection currentResourceId={sample.resource_id} family={{ root, member_count: 4 }} />
            </div>,
        );

        const nav = page.getByRole('navigation', { name: 'Sample Family' }).element();
        const badge = page.getByText('Current sample').element().getBoundingClientRect();
        const icon = page.getByRole('img', { name: 'Sample type: Individual Sample' }).element().getBoundingClientRect();
        const name = page.getByText(sample.name!, { exact: true }).element();
        const identifier = page.getByText('IGSN ' + sample.igsn, { exact: true }).element();
        expect(name.closest('li')).toHaveAttribute('aria-current', 'page');
        expect(name.getBoundingClientRect().top).toBeGreaterThanOrEqual(Math.max(icon.bottom, badge.bottom));
        expect(identifier.getBoundingClientRect().top).toBeGreaterThanOrEqual(name.getBoundingClientRect().bottom);
        for (const field of [name, identifier]) {
            const text = document.createRange();
            text.selectNodeContents(field);
            expect(text.getClientRects().length).toBeLessThanOrEqual(width === 388 ? 2 : 3);
            expect(field.scrollWidth).toBeLessThanOrEqual(field.clientWidth + 1);
        }
        expect(nav.scrollWidth).toBeLessThanOrEqual(nav.clientWidth + 1);
    });
}
